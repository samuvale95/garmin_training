"""Single-workout variant generation in context of the athlete's week and plan.

Takes one planned or Garmin-scheduled session plus a free-text user request and/or
scripted preset ("Senza salite", "Tapis roulant", "Ho solo 30 min", etc.), asks the
LLM with full week/pace/goal context, validates & sanitizes the proposed steps so
Garmin upload never chokes, and falls back deterministically when no model is up.
"""

from __future__ import annotations

import dataclasses
import json
import logging
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import date as date_type
from datetime import timedelta
from typing import TYPE_CHECKING, Any, Literal

from . import llm, move_check, parser, plan_generator, plan_rules
from .checkin import CheckIn
from .models import (
    PaceTarget,
    RaceGoal,
    RepeatBlock,
    Step,
    TrainingSession,
    flatten_steps,
    session_duration_minutes,
    session_fallback_pace,
)
from .plan_generator import PaceBands
from .plan_rules import RuleContext

if TYPE_CHECKING:
    from .levels import DayTraining

logger = logging.getLogger(__name__)

SOURCE_AI: Literal["ai"] = "ai"
SOURCE_RULES: Literal["regole"] = "regole"

MAX_ATTEMPTS = 2


@dataclass(frozen=True)
class VariantPreset:
    id: str
    label: str
    prompt: str


VARIANT_PRESETS: dict[str, VariantPreset] = {
    "no_hills": VariantPreset(
        id="no_hills",
        label="Senza salite",
        prompt=(
            "Oggi non ho salite vicino. Sostituisci eventuali salite o collinare con una "
            "variante in piano che alleni uno stimolo equivalente (es. progressione, variazioni "
            "di ritmo o allunghi controllati in piano) rispettando le fasce di ritmo e la settimana."
        ),
    ),
    "treadmill": VariantPreset(
        id="treadmill",
        label="Tapis roulant",
        prompt=(
            "Adatta questa seduta per essere svolta sul tapis roulant: passi chiari basati sul "
            "tempo, note pratiche su pendenza 1% o gestione del ritmo e recuperi agevoli."
        ),
    ),
    "short_30m": VariantPreset(
        id="short_30m",
        label="Ho solo 30 min",
        prompt=(
            "Riduci la seduta a circa 30 minuti totali mantenendo un breve riscaldamento, lo "
            "stimolo principale condensato e un defaticamento essenziale."
        ),
    ),
    "heavy_legs": VariantPreset(
        id="heavy_legs",
        label="Gambe pesanti",
        prompt=(
            "Ho le gambe pesanti o sono affaticato: alleggerisci intensità e carico trasformando "
            "la seduta in un lavoro facile o controllato senza compromettere il resto della settimana."
        ),
    ),
    "indoor_alt": VariantPreset(
        id="indoor_alt",
        label="Pioggia / indoor",
        prompt=(
            "Proponi un'alternativa indoor (tapis roulant oppure, se indicato o più adatto alla "
            "settimana, potenziamento/core/mobilità a corpo libero) coerente con le altre sedute."
        ),
    ),
    "low_impact": VariantPreset(
        id="low_impact",
        label="Basso impatto",
        prompt=(
            "Riduci lo stress articolare e l'impatto meccanico: preferisci ritmo facile, volume "
            "contenuto oppure una seduta aerobica/forza a basso impatto."
        ),
    ),
}


@dataclass
class VariantProposal:
    session: TrainingSession
    reason: str
    source: Literal["ai", "regole"]
    warnings: list[move_check.Warning] = field(default_factory=list)


VARIANT_SYSTEM_PROMPT = (
    """Sei l'allenatore di Passo. L'atleta è dentro una seduta precisa del suo piano e ti chiede """
    """una variante specifica (es. terreno diverso, poco tempo, tapis roulant, gambe pesanti, pioggia).

Il tuo compito è proporre UNA nuova versione della seduta che:
1. Soddisfi esattamente la richiesta dell'atleta;
2. Rimanga coerente con il piano, l'obiettivo, il livello dell'atleta e soprattutto con le """
    """altre sedute della settimana (non aggiungere sedute dure vicino a un altro lavoro duro o al lungo; """
    """niente forza gambe pesante il giorno prima di qualità o lungo);
3. Usi il formato passi strutturato di Passo così da poter essere sincronizzata subito su Garmin Connect.

Regole sui passi e sui target:
- Sport ammessi: "running", "cycling", "calisthenics", "strength_training", "swimming", "other".
- Mantieni la stessa "date" della seduta originale e lo stesso "sport", salvo che l'atleta chieda """
    """esplicitamente un altro sport / alternativa indoor diversa.
- "type" è uno fra "warmup", "interval", "recovery", "rest", "cooldown".
- "duration_type" è "time" (minuti), "distance" (km) o "reps" (ripetizioni, oppure shorthand "reps": N).
- Se "sport" è "running" e ci sono "fasce_di_ritmo", OGNI passo warmup, interval e cooldown deve """
    """avere "target_pace" dentro "ammesse" ("M:SS" o "M:SS-M:SS"), anche per fartlek, allunghi o """
    """variazioni a sensazione (scegli la fascia facile, soglia o veloce più adatta). Se "fasce_di_ritmo" """
    """è null, non mettere "target_pace" numerici: descrivi lo sforzo in "note".
- I blocchi ripetuti usano {"repeat": N, "steps": [...]}. Un solo livello di annidamento.
- Per "calisthenics" / "strength_training", gli esercizi possono usare "exercise" scelto fra: """
    + plan_generator.EXERCISE_PROMPT_LIST
    + """. Per altri esercizi metti una chiara "note".
- Nuoto ("swimming"): usa "meters" (multipli di 25) e "stroke" ("free", "backstroke", "breaststroke", "fly", "individual_medley", "drill", "any_stroke").
- Bici ("cycling"): passi a tempo con "note" chiare di zona/cadenza.

Rispondi SOLO con un oggetto JSON valido, senza testo attorno e senza markdown:
{
  "session": {
    "date": "YYYY-MM-DD",
    "sport": "running",
    "title": "Titolo breve e concreto",
    "description": "1-2 frasi motivanti e pratiche in italiano.",
    "steps": [
      {"type": "warmup", "duration_type": "time", "duration_value": 10, "target_pace": "5:45", "note": "..."}
    ]
  },
  "reason": "1-2 frasi in italiano che spiegano perché questa variante preserva l'obiettivo e si incastra nella settimana."
}"""
)


def _step_to_prompt_dict(step: Step | RepeatBlock) -> dict[str, Any]:
    if isinstance(step, RepeatBlock):
        return {"repeat": step.reps, "steps": [_step_to_prompt_dict(s) for s in step.steps]}
    out: dict[str, Any] = {
        "type": step.type,
        "duration_type": step.duration_type,
        "duration_value": step.duration_value,
    }
    if step.target_pace is not None:
        out["target_pace"] = (
            f"{plan_generator._pace(step.target_pace.slower_sec_per_km)}-"
            f"{plan_generator._pace(step.target_pace.faster_sec_per_km)}"
        )
    if step.exercise:
        out["exercise"] = step.exercise
    if step.note:
        out["note"] = step.note
    if step.stroke:
        out["stroke"] = step.stroke
    if step.equipment:
        out["equipment"] = step.equipment
    return out


def _session_summary_dict(session: TrainingSession) -> dict[str, Any]:
    return {
        "data": session.date.isoformat(),
        "sport": session.sport,
        "titolo": session.title,
        "minuti": round(session_duration_minutes(session)),
        "tipo": plan_rules.session_kind(session),
    }


def resolve_instruction(instruction: str, preset: str | None) -> str:
    parts: list[str] = []
    if preset and preset in VARIANT_PRESETS:
        parts.append(VARIANT_PRESETS[preset].prompt)
    cleaned = (instruction or "").strip()
    if cleaned:
        parts.append(cleaned)
    return " ".join(parts).strip()


def build_variant_brief(
    *,
    target: TrainingSession,
    instruction: str,
    preset: str | None = None,
    week_sessions: Sequence[TrainingSession] = (),
    done_this_week: Sequence[TrainingSession] = (),
    level: int = 2,
    goal: RaceGoal | None = None,
    bands: PaceBands | None = None,
    recent_checkins: Sequence[CheckIn] = (),
) -> list[dict[str, str]]:
    from .levels import LEVEL_MEANINGS, LEVEL_NAMES

    combined = resolve_instruction(instruction, preset)
    facts = {
        "seduta_originale": {
            "data": target.date.isoformat(),
            "sport": target.sport,
            "titolo": target.title,
            "descrizione": target.description,
            "durata_min": round(session_duration_minutes(target)),
            "tipo": plan_rules.session_kind(target),
            "passi": [_step_to_prompt_dict(s) for s in target.steps],
        },
        "istruzione_atleta": combined,
        "preset": preset,
        "livello": {
            "numero": level,
            "nome": LEVEL_NAMES.get(level, str(level)),
            "significato": LEVEL_MEANINGS.get(level),
        },
        "obiettivo": None
        if goal is None
        else {
            "nome": goal.name,
            "data": goal.race_date.isoformat(),
            "distanza_km": goal.distance_km,
            "tempo_obiettivo": plan_generator._hms(goal.target_time_seconds) if goal.target_time_seconds else None,
        },
        "fasce_di_ritmo": None
        if bands is None
        else {
            "facile": bands.easy.label(),
            "soglia": bands.threshold.label(),
            "veloce": bands.fast.label(),
            "ammesse": f"{plan_generator._pace(bands.slowest)}-{plan_generator._pace(bands.fastest)}",
        },
        "altre_sedute_settimana": [
            _session_summary_dict(s)
            for s in sorted(week_sessions, key=lambda item: item.date)
        ],
        "gia_svolte_settimana": [
            _session_summary_dict(s)
            for s in sorted(done_this_week, key=lambda item: item.date)
        ],
        "checkin_recenti": [
            {
                "data": c.date.isoformat(),
                "stato": c.body,
                "sforzo": c.effort,
                "zona_dolore": c.pain_area,
            }
            for c in recent_checkins
        ],
        "regole": plan_generator._rules_in_words(level),
    }
    return [
        {"role": "system", "content": VARIANT_SYSTEM_PROMPT},
        {"role": "user", "content": json.dumps(facts, ensure_ascii=False)},
    ]


def _parse_variant_response(
    raw: str,
    target: TrainingSession,
    bands: PaceBands | None,
) -> tuple[TrainingSession | None, str | None, list[str]]:
    data = llm.parse_json_object(raw)
    if data is None:
        return None, None, ["La risposta non è un oggetto JSON valido."]

    raw_session = data.get("session")
    if not isinstance(raw_session, dict):
        # Accept top-level session shape if the model omitted the wrapper key.
        if "title" in data and "steps" in data:
            raw_session = dict(data)
        else:
            return None, None, ['La risposta JSON deve contenere l\'oggetto "session".']
    else:
        raw_session = dict(raw_session)

    raw_session["date"] = target.date.isoformat()
    raw_session.setdefault("sport", target.sport)

    plan_generator._rescue_exercises([raw_session])
    sessions, errors = parser.parse_sessions([raw_session])
    if errors or not sessions:
        return None, None, errors or ["Seduta proposta non valida."]

    candidate = sessions[0]
    if candidate.sport != "other" and not candidate.steps:
        return None, None, ["La variante proposta deve contenere almeno un passo."]
    if candidate.sport == plan_rules.RUNNING:
        pace_errors = plan_generator._check_paces(candidate, bands)
        if pace_errors:
            return None, None, pace_errors

    preserved_pool = target.pool_length_m if candidate.sport == "swimming" else None
    candidate = dataclasses.replace(
        candidate,
        priority=target.priority,
        min_duration_minutes=target.min_duration_minutes,
        pool_length_m=candidate.pool_length_m or preserved_pool,
        is_short_active=False,
    )
    reason = str(data.get("reason") or "").strip() or (
        "Variante adattata alle tue indicazioni nel rispetto dell'equilibrio settimanale."
    )
    return candidate, reason, []


def _infer_kind_from_text(instruction: str, preset: str | None) -> str:
    if preset and preset in VARIANT_PRESETS:
        return preset
    text = instruction.lower()
    if any(tok in text for tok in ("salit", "collin", "piano", "dislivell", "montagn")):
        return "no_hills"
    if any(tok in text for tok in ("tapis", "treadmill")):
        return "treadmill"
    if any(tok in text for tok in ("pioggi", "temporale", "indoor", "dentro", "casa", "palestra")):
        return "indoor_alt"
    if any(tok in text for tok in ("30", "25", "breve", "cort", "poco tempo", "veloce")):
        return "short_30m"
    if any(tok in text for tok in ("pesant", "stanc", "affatic", "dolor", "facil", "legger", "scaric")):
        return "heavy_legs"
    if any(tok in text for tok in ("impatt", "ginocch", "tendin", "articol")):
        return "low_impact"
    return "generic"


def _pace_target(bands: PaceBands | None, fallback_sec: float | None, role: str = "easy") -> PaceTarget | None:
    if bands is not None:
        if role == "threshold":
            return bands.threshold.target()
        if role == "fast":
            return bands.fast.target()
        return bands.easy.target()
    if fallback_sec is not None:
        centre = round(fallback_sec)
        return PaceTarget(slower_sec_per_km=centre + 15, faster_sec_per_km=max(120, centre - 15))
    return None


def _steps_to_time(steps: Sequence[Step | RepeatBlock], fallback_pace: float | None) -> list[Step | RepeatBlock]:
    out: list[Step | RepeatBlock] = []
    for item in steps:
        if isinstance(item, RepeatBlock):
            out.append(RepeatBlock(reps=item.reps, steps=[s for s in _steps_to_time(item.steps, fallback_pace) if isinstance(s, Step)]))
            continue
        if item.duration_type == "distance":
            pace = (
                (item.target_pace.slower_sec_per_km + item.target_pace.faster_sec_per_km) / 2
                if item.target_pace
                else (fallback_pace or 360.0)
            )
            minutes = max(1.0, round(item.duration_value * pace / 60.0, 1))
            note = f"{item.note} · tapis roulant pendenza 1%".strip(" ·") if item.note else "Tapis roulant, pendenza 1%"
            out.append(dataclasses.replace(item, duration_type="time", duration_value=minutes, note=note))
        else:
            note = item.note or ("Tapis roulant, pendenza 1%" if item.type == "interval" else None)
            out.append(dataclasses.replace(item, note=note))
    return out


def _shrink_to_target_minutes(steps: Sequence[Step | RepeatBlock], target_minutes: int, easy_pace: float | None) -> list[Step | RepeatBlock]:
    if not steps:
        return [Step("interval", "time", float(target_minutes), note="Versione compatta da 30 minuti")]
    out: list[Step | RepeatBlock] = []
    for item in steps:
        if isinstance(item, RepeatBlock):
            out.append(RepeatBlock(reps=max(2, round(item.reps * 0.55)), steps=list(item.steps)))
        elif item.type in ("warmup", "cooldown") and item.duration_type == "time":
            out.append(dataclasses.replace(item, duration_value=float(max(4, min(8, round(item.duration_value * 0.6))))))
        elif item.duration_type == "time":
            out.append(dataclasses.replace(item, duration_value=float(max(10, min(20, round(item.duration_value * 0.6))))))
        elif item.duration_type == "distance":
            pace = easy_pace or 360.0
            mins = max(8, min(20, round((item.duration_value * pace / 60.0) * 0.6)))
            out.append(dataclasses.replace(item, duration_type="time", duration_value=float(mins)))
        else:
            out.append(item)
    return out


def fallback_variant(
    *,
    target: TrainingSession,
    instruction: str,
    preset: str | None = None,
    bands: PaceBands | None = None,
    week_sessions: Sequence[TrainingSession] = (),
) -> tuple[TrainingSession, str]:
    """Deterministic local fallback when the LLM is unavailable or invalid."""
    mode = _infer_kind_from_text(instruction, preset)
    flat = flatten_steps(target.steps)
    fallback_pace = session_fallback_pace(flat)
    total_min = max(20, round(session_duration_minutes(target))) if target.steps else 40
    easy_target = _pace_target(bands, fallback_pace, "easy")
    threshold_target = _pace_target(bands, fallback_pace, "threshold")
    fast_target = _pace_target(bands, fallback_pace, "fast")
    base_title = re.sub(r"\s*\(variante.*?\)\s*$", "", target.title, flags=re.IGNORECASE).strip()

    if mode == "no_hills" and target.sport == plan_rules.RUNNING:
        kind = plan_rules.session_kind(target)
        if kind == plan_rules.KIND_QUALITY or any(
            tok in (target.title + " " + (target.description or "")).lower()
            for tok in ("salit", "hill", "collin", "sprint", "ripet")
        ):
            work_budget = max(12, min(24, total_min - 20))
            reps = max(4, min(8, round(work_budget / 3)))
            steps: list[Step | RepeatBlock] = [
                Step("warmup", "time", 12, easy_target, note="Corsa facile in piano"),
                RepeatBlock(
                    reps=reps,
                    steps=[
                        Step("interval", "time", 2, fast_target or threshold_target, note="Variazione brillante in piano, spinta elastica"),
                        Step("recovery", "time", 1.5, easy_target, note="Corsa leggera di recupero"),
                    ],
                ),
                Step("cooldown", "time", 8, easy_target),
            ]
            reason = (
                "Ho convertito il lavoro in salita in variazioni controllate in piano di durata equivalente: "
                "allena reattività neuromuscolare ed economia senza richiedere pendenze."
            )
            title = f"Variazioni in piano {reps}×2'"
            desc = "Alternativa in piano alla seduta originaria: stesso stimolo brillante su terreno pianeggiante."
        else:
            main_min = max(15, total_min - 10)
            steps = [
                Step("warmup", "time", 5, easy_target, note="Avvio sciolto in piano"),
                Step("interval", "time", main_min, easy_target, note="Ritmo facile regolare in piano"),
                RepeatBlock(
                    reps=4,
                    steps=[
                        Step("interval", "time", 0.33, fast_target or threshold_target, note="Allungo di 20s in piano, postura alta"),
                        Step("recovery", "time", 0.67, easy_target),
                    ],
                ),
            ]
            reason = (
                "Ho mantenuto la seduta tutta in piano con qualche breve allungo finale per dare brillantezza "
                "senza aggiungere fatica al carico settimanale."
            )
            title = f"{base_title} in piano"
            desc = "Corsa regolare su percorso pianeggiante con allunghi finali leggeri."
        return dataclasses.replace(target, title=title, description=desc, steps=steps, is_short_active=False), reason

    if mode == "treadmill" and target.sport == plan_rules.RUNNING:
        steps = _steps_to_time(target.steps, fallback_pace) if target.steps else [
            Step("warmup", "time", 8, easy_target, note="Tapis roulant, pendenza 1%"),
            Step("interval", "time", max(15, total_min - 13), easy_target, note="Tapis roulant, passo regolare"),
            Step("cooldown", "time", 5, easy_target),
        ]
        return (
            dataclasses.replace(
                target,
                title=f"{base_title} (tapis roulant)",
                description="Versione convertita a tempo per il tapis roulant: imposta pendenza all'1% per simulare la strada.",
                steps=steps,
                is_short_active=False,
            ),
            "Ho convertito i blocchi in passi a tempo gestibili sul tapis roulant mantenendo volume e intensità della seduta.",
        )

    if mode == "short_30m":
        steps = _shrink_to_target_minutes(target.steps, 30, fallback_pace)
        return (
            dataclasses.replace(
                target,
                title=f"{base_title} (30')",
                description="Versione compressa da circa 30 minuti per salvaguardare continuità e recupero.",
                steps=steps,
                is_short_active=False,
            ),
            "Ho ridotto il volume a circa 30 minuti preservando la struttura principale della seduta.",
        )

    if mode in ("heavy_legs", "low_impact"):
        if target.sport == plan_rules.RUNNING:
            easy_min = max(20, min(45, round(total_min * 0.75)))
            steps = [Step("interval", "time", float(easy_min), easy_target, note="Corsa facile di scarico, ascolta le gambe")]
            return (
                dataclasses.replace(
                    target,
                    title=f"Fondo facile {easy_min}'",
                    description="Ritmo facile e durata ridotta per assorbire la fatica senza saltare l'uscita.",
                    steps=steps,
                    is_short_active=False,
                ),
                "Ho abbassato intensità e durata a un fondo facile di scarico per proteggere le gambe nel resto della settimana.",
            )
        steps = _shrink_to_target_minutes(target.steps, max(20, round(total_min * 0.7)), fallback_pace)
        return (
            dataclasses.replace(
                target,
                title=f"{base_title} (leggera)",
                description="Versione controllata a minor carico per favorire il recupero.",
                steps=steps,
                is_short_active=False,
            ),
            "Ho ridotto volume e impegno muscolare mantenendo la mobilità e la continuità della settimana.",
        )

    if mode == "indoor_alt":
        # Respect the rule: no heavy legs the day before a hard run in the week.
        next_day = target.date + timedelta(days=1)
        hard_tomorrow = any(
            s.date == next_day and s.sport == plan_rules.RUNNING and plan_rules.session_kind(s) in plan_rules.HARD_KINDS
            for s in week_sessions
        )
        if target.sport == plan_rules.RUNNING and not any(tok in instruction.lower() for tok in ("forza", "core", "corpo libero", "no tapis")):
            steps = _steps_to_time(target.steps, fallback_pace) if target.steps else [
                Step("interval", "time", float(min(45, total_min)), easy_target, note="Tapis roulant pendenza 1%"),
            ]
            return (
                dataclasses.replace(
                    target,
                    title=f"{base_title} indoor",
                    description="Alternativa al coperto sul tapis roulant con impegno aerobico equivalente.",
                    steps=steps,
                    is_short_active=False,
                ),
                "Ho adattato la seduta in chiave indoor sul tapis roulant per mantenere inalterato il piano settimanale.",
            )
        upper_core_steps: list[Step | RepeatBlock] = [
            Step("warmup", "time", 6, note="Mobilità anche, caviglie e spalle"),
            RepeatBlock(
                reps=3,
                steps=[
                    Step("interval", "reps", 10, exercise="PUSH_UP"),
                    Step("rest", "time", 0.75),
                    Step("interval", "time", 0.75, exercise="PLANK", note="Core compatto"),
                    Step("rest", "time", 0.75),
                    Step("interval", "reps", 12, exercise="GLUTE_BRIDGE" if hard_tomorrow else "AIR_SQUAT", note="Controllato"),
                    Step("rest", "time", 1.0),
                ],
            ),
            Step("cooldown", "time", 5, note="Stretching dolce"),
        ]
        return (
            dataclasses.replace(
                target,
                sport="strength_training",
                title="Indoor: Core e Forza leggera",
                description="Circuito indoor a corpo libero pensato per completare la settimana senza appesantire le gambe.",
                steps=upper_core_steps,
                is_short_active=False,
            ),
            (
                "Ho proposto una seduta indoor su core e parte alta (senza sovraccaricare le gambe vista la corsa impegnativa del giorno dopo)."
                if hard_tomorrow
                else "Ho convertito la seduta in un circuito indoor di core e forza funzionale coerente con la settimana."
            ),
        )

    # Generic fallback: gentle adapted copy preserving sport & balanced volume.
    adapted = move_check.adapt(target) if target.sport == plan_rules.RUNNING else target
    if adapted is target:
        steps = _shrink_to_target_minutes(target.steps, max(25, round(total_min * 0.85)), fallback_pace)
        adapted = dataclasses.replace(
            target,
            title=f"{base_title} (variante)",
            description=target.description or "Variante adattata della seduta originale.",
            steps=steps,
            is_short_active=False,
        )
    else:
        adapted = dataclasses.replace(adapted, is_short_active=False)
    return (
        adapted,
        "Il servizio AI non era raggiungibile: ho preparato una variante guidata compatibile con i tuoi ritmi e con la settimana.",
    )


def propose_variant(
    *,
    target: TrainingSession,
    instruction: str,
    preset: str | None = None,
    week_sessions: Sequence[TrainingSession] = (),
    done_this_week: Sequence[TrainingSession] = (),
    level: int = 2,
    goal: RaceGoal | None = None,
    bands: PaceBands | None = None,
    recent_checkins: Sequence[CheckIn] = (),
    compose: Callable[[list[dict[str, str]]], str | None] = llm.compose_session_variant,
) -> tuple[TrainingSession, str, Literal["ai", "regole"]]:
    """Ask the LLM (1 retry on format/pace errors) and fall back cleanly if needed."""
    messages = build_variant_brief(
        target=target,
        instruction=instruction,
        preset=preset,
        week_sessions=week_sessions,
        done_this_week=done_this_week,
        level=level,
        goal=goal,
        bands=bands,
        recent_checkins=recent_checkins,
    )

    for attempt in range(MAX_ATTEMPTS):
        raw = compose(messages)
        if raw is None:
            break
        candidate, reason, errors = _parse_variant_response(raw, target, bands)
        if candidate is not None and reason is not None:
            return candidate, reason, SOURCE_AI
        logger.info("session variant attempt %d rejected: %s", attempt + 1, errors)
        if attempt == 0:
            listed = "\n".join(f"- {e}" for e in errors)
            messages = [
                *messages,
                {"role": "assistant", "content": raw},
                {
                    "role": "user",
                    "content": (
                        "La variante proposta non rispetta questi vincoli:\n"
                        f"{listed}\n"
                        "Correggila e rispondi SOLO con l'oggetto JSON richiesto."
                    ),
                },
            ]

    fallback_session, fallback_reason = fallback_variant(
        target=target,
        instruction=instruction,
        preset=preset,
        bands=bands,
        week_sessions=week_sessions,
    )
    return fallback_session, fallback_reason, SOURCE_RULES


def generate_variant(
    *,
    target: TrainingSession,
    session_id: str | None,
    instruction: str,
    preset: str | None = None,
    stored: Sequence[dict] = (),
    days: Sequence["DayTraining"] = (),
    checkins: Sequence[CheckIn] = (),
    context: RuleContext,
    today: date_type,
    goal: RaceGoal | None = None,
    bands: PaceBands | None = None,
    confirmed: set[str] = frozenset(),
    compose: Callable[[list[dict[str, str]]], str | None] = llm.compose_session_variant,
) -> VariantProposal:
    """High-level entry point: builds week context, generates variant, checks schedule warnings."""
    monday = target.date - timedelta(days=target.date.weekday())
    span_start = monday - timedelta(days=1)
    span_end = monday + timedelta(days=7)

    week_sessions: list[TrainingSession] = []
    for raw in stored:
        if session_id and str(raw.get("id")) == str(session_id):
            continue
        raw_date = date_type.fromisoformat(raw["date"])
        if not session_id and raw_date == target.date and raw.get("title") == target.title:
            continue
        if span_start <= raw_date <= span_end:
            week_sessions.append(plan_generator.session_from_dict(raw))

    done_this_week = plan_generator.done_sessions(days, span_start, min(span_end, today))

    variant, reason, source = propose_variant(
        target=target,
        instruction=instruction,
        preset=preset,
        week_sessions=week_sessions,
        done_this_week=done_this_week,
        level=context.effective_level,
        goal=goal,
        bands=bands,
        recent_checkins=checkins,
        compose=compose,
    )

    warnings = move_check.check_candidate_session(
        candidate=variant,
        session_id=session_id,
        stored=stored,
        days=days,
        checkins=checkins,
        context=context,
        today=today,
        confirmed=confirmed,
    )

    return VariantProposal(session=variant, reason=reason, source=source, warnings=warnings)
