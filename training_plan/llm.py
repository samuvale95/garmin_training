"""The one place in this codebase that talks to a language model.

Nothing else imports a provider SDK or knows a model name. Two roles, configured
separately because they have different requirements:

- **text** -- writes one or two Italian sentences over numbers that have *already* been
  computed. Any decent model does this.
- **vision** -- reads a photo of a plate and returns macros. Needs a vision-capable
  model, which rules out DeepSeek's text-only line entirely.

Both go through OpenRouter's OpenAI-compatible endpoint, so switching between Qwen and
DeepSeek is an env var, and pointing the whole thing at a local Ollama/vLLM server is
the same env var -- which is the door worth keeping open, since the vision role means
photographs of the user's food leaving the machine.

**Every function here returns `None` instead of raising.** No screen may depend on a
model being reachable: the callers have a deterministic sentence to fall back to and a
manual-entry path, and a nutrition screen that errors out because a third-party API
timed out would be worse than one that quietly says less. This is the same rule
`body_insights.py` applies to Garmin's undocumented fields.

The model is never asked for a number that could be computed instead. It phrases
`nutrition.py`'s arithmetic, and it reads a photograph -- a genuinely perceptual task
with no closed-form answer. That boundary is the design.
"""

from __future__ import annotations

import base64
import json
import logging
import os
from typing import Any, Literal

import httpx
from pydantic import BaseModel, Field, ValidationError

logger = logging.getLogger(__name__)

DEFAULT_BASE_URL = "https://openrouter.ai/api/v1"

# Defaults verified against OpenRouter's live model list. Both are picked for being
# cheap enough that a per-meal call is not worth thinking about:
#
# - text: DeepSeek v3.2, ~$0.27/M in. It writes one sentence; there is nothing to reason
#   about, so a thinking model would only add latency.
# - vision: Qwen3-VL 235B instruct, ~$0.21/M in. A dedicated vision-language model, and
#   the whole reason the vision role exists as a separate setting -- DeepSeek has no
#   vision model at all.
#
# Both move: re-check `https://openrouter.ai/api/v1/models` rather than trusting these.
DEFAULT_TEXT_MODEL = "deepseek/deepseek-v3.2"
DEFAULT_VISION_MODEL = "qwen/qwen3-vl-235b-a22b-instruct"

DEFAULT_TIMEOUT_S = 20.0


def _api_key() -> str | None:
    """The OpenRouter key.

    `OPENRUTER_API_KEY` is the spelling in this project's `.env` -- read first, with the
    correctly-spelled name accepted too so a later fix to the `.env` doesn't silently
    turn the feature off.
    """
    return os.getenv("OPENRUTER_API_KEY") or os.getenv("OPENROUTER_API_KEY") or None


def _base_url() -> str:
    return os.getenv("LLM_BASE_URL", DEFAULT_BASE_URL).rstrip("/")


def _timeout() -> float:
    try:
        return float(os.getenv("LLM_TIMEOUT_S", DEFAULT_TIMEOUT_S))
    except ValueError:
        return DEFAULT_TIMEOUT_S


def configured() -> bool:
    return _api_key() is not None


def photo_upload_enabled() -> bool:
    """Whether a plate photo may be sent to a hosted model.

    On when a key is configured, and switched off with `PASSO_PHOTO_UPLOAD=0`. The
    setting exists because this is the one call in the app that sends a photograph
    taken inside the user's home to a third party -- `config_state()` reports it so the
    UI can say so plainly rather than leaving it buried here.
    """
    raw = os.getenv("PASSO_PHOTO_UPLOAD")
    if raw is not None:
        return raw.strip().lower() not in ("0", "false", "no", "off", "")
    return _api_key() is not None


def config_state() -> dict:
    """What the client needs to decide which states to render -- never the key itself."""
    return {
        "configured": _api_key() is not None,
        "text_model": os.getenv("LLM_TEXT_MODEL", DEFAULT_TEXT_MODEL),
        "vision_model": os.getenv("LLM_VISION_MODEL", DEFAULT_VISION_MODEL),
        "photo_upload_enabled": photo_upload_enabled(),
    }


def _post_chat(
    model: str, messages: list[dict], *, max_tokens: int, json_object: bool, timeout: float | None = None
) -> str | None:
    """One chat completion, or `None` for every possible failure.

    Deliberately built on `httpx` (already a dependency) rather than the `openai`
    client: this is one POST with a JSON body, and the SDK would add a dependency, its
    own retry policy and its own timeout semantics on top of a wire format that is
    stable precisely because everyone re-implements it.
    """
    key = _api_key()
    if not key:
        return None

    payload: dict[str, Any] = {"model": model, "messages": messages, "max_tokens": max_tokens}
    if json_object:
        # Best-effort: support varies by model and OpenRouter passes it through. The
        # parser downstream never assumes it worked (see `_parse_json_object`).
        payload["response_format"] = {"type": "json_object"}

    try:
        response = httpx.post(
            f"{_base_url()}/chat/completions",
            headers={
                "Authorization": f"Bearer {key}",
                # OpenRouter attributes traffic with these; harmless anywhere else.
                "HTTP-Referer": "https://passo.local",
                "X-Title": "Passo",
            },
            json=payload,
            timeout=timeout if timeout is not None else _timeout(),
        )
        response.raise_for_status()
        data = response.json()
    except Exception:  # noqa: BLE001 - an unreachable model degrades, never raises
        logger.warning("LLM call to %s failed, degrading", model, exc_info=True)
        return None

    try:
        content = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        logger.warning("LLM response from %s had no content: %r", model, data)
        return None
    return content.strip() if isinstance(content, str) and content.strip() else None


def _parse_json_object(raw: str) -> dict | None:
    """The model's reply as a dict, tolerating the two things models do to JSON.

    They wrap it in a ```json fence, and they prepend a sentence of commentary. Neither
    is worth a retry on its own, so both are stripped here before the retry ladder in
    `estimate_macros_from_photo` decides anything.
    """
    text = raw.strip()
    if text.startswith("```"):
        text = text.split("```")[1] if "```" in text[3:] else text[3:]
        if text.lstrip().startswith("json"):
            text = text.lstrip()[4:]
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end <= start:
        return None
    try:
        parsed = json.loads(text[start : end + 1])
    except ValueError:
        return None
    return parsed if isinstance(parsed, dict) else None


# ---- the text role ------------------------------------------------------------------

# The voice guidance, and the hard rules. The two "must not" clauses are the load-bearing
# ones: a model that invents a number breaks the promise that every figure on screen can
# be recomputed by hand, and one that moralises about food breaks the framing the whole
# feature is built on.
FUELLING_SYSTEM_PROMPT = """Sei la voce di Passo, un'app di allenamento per la corsa.

Scrivi UNA frase, al massimo DUE, in italiano, per dire a chi corre come mangiare oggi
in funzione dell'allenamento di domani.

Regole assolute:
- Non inventare numeri. Usa solo quelli che ti vengono dati, e solo se servono.
- Il tema è il RIFORNIMENTO, mai la restrizione: niente calorie da tagliare, niente peso,
  niente giudizi su cosa è stato mangiato, mai la parola "dieta".
- Tono asciutto, concreto, amichevole. Niente entusiasmo, niente esclamativi, niente
  emoji, niente elenchi.
- Parla di cibo vero (pasta, riso, pane, frutta), non di macronutrienti astratti.
- Rispondi solo con la frase, senza virgolette e senza preamboli."""

GOAL_SYSTEM_PROMPT = """Sei la voce di Passo, un'app di allenamento per la corsa.

Scrivi UNA frase, al massimo DUE, in italiano, che spieghi a chi corre come sta andando
verso la sua gara obiettivo.

Regole assolute:
- Il giudizio è già calcolato e te lo passo io ("fascia", "frase_di_riferimento"): la tua
  frase lo spiega, non lo ribalta e non ne aggiunge di nuovi.
- Usa solo i numeri che ti do. Non inventare tempi, ritmi, chilometri o percentuali, e
  non trasformare il giudizio in una probabilità.
- Se c'è un "segnale_di_rischio" o la fascia è stata abbassata per la costanza, nominalo.
- Rispetta il "tono": se è morbido, ricorda che mancano molte settimane.
- Sii onesto: se l'obiettivo è ambizioso dillo, senza addolcirlo e senza drammatizzarlo.
- Tono asciutto e concreto. Niente esclamativi, niente emoji, niente elenchi.
- Rispondi solo con la frase, senza virgolette e senza preamboli."""


READINESS_SYSTEM_PROMPT = """Sei la voce di Passo, un'app di allenamento per la corsa.

Scrivi UNA frase, al massimo DUE, in italiano, che dica a chi corre come sta oggi e cosa
farne dell'allenamento previsto.

Regole assolute:
- La decisione è già presa e te la passo io ("stato", "azione", "alternativa"): la tua
  frase la spiega, non la ridiscute e non la contraddice mai.
- Usa i segnali che ti do e i loro numeri. Non inventarne altri e non aggiungere cifre.
- Non sei un medico: niente diagnosi, niente ipotesi su malattie, niente allarmi. Se il
  corpo è messo male dillo come lo direbbe un allenatore, non un referto.
- Tono asciutto e adulto. Niente esclamativi, niente emoji, niente elenchi, niente
  incoraggiamenti da poster.
- Rispondi solo con la frase, senza virgolette e senza preamboli."""


GOAL_FIT_SYSTEM_PROMPT = """Sei la voce di Passo, un'app di allenamento per la corsa.

Chi corre ha appena detto qual è la sua gara obiettivo, e nel piano ci sono già degli
allenamenti scritti prima. Scrivi UNA frase, al massimo DUE, in italiano, che dica come
quel piano si rapporta a quella gara.

Regole assolute:
- Il giudizio è già calcolato e te lo passo io ("giudizio", "osservazioni"): la tua frase
  lo spiega, non lo ribalta e non ne aggiunge di nuovi.
- Usa solo i numeri che ti do. Non inventare chilometri, ritmi, tempi o percentuali.
- Se qualcosa risulta "sconosciuto", dillo come un limite tuo ("non vedo i passi delle
  sedute"), non come un difetto del piano.
- Non riscrivere il piano e non elencare allenamenti da fare: qui si constata, non si
  programma.
- Tono asciutto e adulto. Niente esclamativi, niente emoji, niente elenchi.
- Rispondi solo con la frase, senza virgolette e senza preamboli."""


COACH_SYSTEM_PROMPT = """Sei l'allenatore personale di chi usa Passo, un'app di allenamento.

Hai davanti le misure di tecnica di una seduta appena finita. Scrivi DUE frasi, al
massimo TRE, in italiano, che dicano come è andata e cosa provare nella prossima.

Regole assolute:
- Le misure, i giudizi e l'esercizio da fare te li passo io già decisi: la tua risposta
  li spiega, non li ribalta e non ne aggiunge di nuovi.
- Non inventare numeri. Usa solo quelli che ti do, e solo se servono davvero.
- Parla come un allenatore che conosce l'atleta: diretto, concreto, niente complimenti
  di circostanza e niente allarmi. Se una cosa va bene, una riga basta.
- Un solo punto su cui lavorare, quello che ti do. Non elencarne altri.
- Non sei un medico e non sei un fisioterapista: niente diagnosi, niente ipotesi su
  infortuni, niente esercizi di riabilitazione.
- Niente esclamativi, niente emoji, niente elenchi puntati.
- Rispondi solo con le frasi, senza virgolette e senza preamboli."""


SUMMARY_SYSTEM_PROMPT = """Sei l'allenatore di chi usa Passo, un'app di allenamento.

Hai davanti il resoconto di una settimana. Scrivi UNA frase, al massimo DUE, in italiano,
che dica come è andata e una cosa su cui puntare la settimana dopo.

Regole assolute:
- Usa solo i numeri che ti do. Non inventarne altri.
- La costanza conta più dei chilometri: se la persona si è allenata con regolarità dillo,
  anche se il volume è basso.
- Se c'è un dolore, la prima cosa è quella, detta come la direbbe un allenatore: niente
  diagnosi, niente allarmi.
- Niente complimenti di circostanza, niente esclamativi, niente emoji, niente elenchi.
- Rispondi solo con le frasi, senza virgolette e senza preamboli."""


WORKOUT_DIAGNOSIS_SYSTEM_PROMPT = """Sei l'allenatore esperto di chi usa Passo, un'app di allenamento per la corsa.

Hai davanti l'analisi diagnostica causale di una seduta appena conclusa (possibili anomalie,
salti improvvisi di frequenza cardiaca o cadenza, cali di falcata o gestione delle salite).
Scrivi DUE frasi, al massimo TRE, in italiano, che spieghino con precisione COSA è successo,
PERCHÉ è successo in base ai dati incrociati e COME correggersi nella prossima uscita.

Regole assolute:
- Le cause, i numeri e le azioni correttive te li passo io già verificati: la tua sintesi
  li spiega chiaramente, non li contraddice e non ne inventa di nuovi.
- Se c'è stato un Cadence Lock (aggancio del sensore ottico alla cadenza dei passi), rassicura
  l'atleta spiegando che si tratta di un artefatto del sensore ottico e non di un problema cardiaco.
- Se c'è stato un cedimento di falcata o una partenza troppo veloce, spiega il meccanismo fisico.
- Se c'è "analisi_gara", parti da come è stata gestita la corsa (le metà, il calo finale) e
  adatta il dettaglio a "livello_atleta": 1 parole semplici e niente sigle, 3 linguaggio tecnico.
- Se "affidabilita_battito" non è "affidabile", non trarre conclusioni dai battiti del tratto
  indicato e dillo.
- Tono asciutto, tecnico, adulto, privo di allarmismi e di esclamativi o emoji.
- Rispondi solo con le frasi, senza virgolette e senza preamboli."""


def _write_sentence(system_prompt: str, facts: dict) -> str | None:
    content = _post_chat(
        os.getenv("LLM_TEXT_MODEL", DEFAULT_TEXT_MODEL),
        [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": json.dumps(facts, ensure_ascii=False)},
        ],
        max_tokens=260,
        json_object=False,
    )
    if content is None:
        return None
    # Models like to wrap a single sentence in quotes despite being told not to.
    return content.strip().strip('"').strip()


def write_fuelling_narrative(facts: dict) -> str | None:
    """The fuelling sentence, or `None` -- the caller falls back to
    `nutrition.templated_advice`, which is written to stand on its own."""
    return _write_sentence(FUELLING_SYSTEM_PROMPT, facts)


def write_readiness_narrative(facts: dict) -> str | None:
    """The day's verdict, phrased. `None` whenever the model is unavailable -- the
    screen already has `DayVerdict.headline`, which is deterministic, and loses only the
    prose."""
    return _write_sentence(READINESS_SYSTEM_PROMPT, facts)


def write_goal_fit_narrative(facts: dict) -> str | None:
    """How the plan already in the app lines up with the race just named. `None` when
    the model is unavailable -- the screen keeps `GoalFit.headline`, which is
    deterministic."""
    return _write_sentence(GOAL_FIT_SYSTEM_PROMPT, facts)


def write_coach_narrative(facts: dict) -> str | None:
    """The technique read, phrased by a coach. `None` when the model is unavailable --
    the screen keeps `ActivityForm.headline` and `focus`, both deterministic, and loses
    only the prose around them."""
    return _write_sentence(COACH_SYSTEM_PROMPT, facts)


def write_summary_narrative(facts: dict) -> str | None:
    """The week, phrased. `None` when the model is unavailable -- the screen keeps the
    summary's headline, which is deterministic."""
    return _write_sentence(SUMMARY_SYSTEM_PROMPT, facts)


def write_goal_narrative(facts: dict) -> str | None:
    """The goal-confidence sentence (`race_prediction.prediction_facts`). `None` when the
    model is unavailable -- the screen keeps the templated `summary`, which says the
    same thing."""
    return _write_sentence(GOAL_SYSTEM_PROMPT, facts)


def write_workout_diagnosis(facts: dict) -> str | None:
    """The multi-signal workout root-cause diagnosis. `None` when the model is
    unavailable -- callers keep the deterministic headline and findings."""
    return _write_sentence(WORKOUT_DIAGNOSIS_SYSTEM_PROMPT, facts)


# ---- the vision role ----------------------------------------------------------------


class MacroEstimate(BaseModel):
    """What the vision model is asked for, and the shape the answer must arrive in.

    `confidence` is the model's own, and it is not decoration: portion size from a
    single photo is genuinely hard, and an estimate the model is unsure of has to *look*
    unsure on screen or the number acquires an authority it has not earned.
    """

    description: str = Field(min_length=1, max_length=200)
    kcal: float = Field(ge=0, le=5000)
    carb_g: float = Field(ge=0, le=1000)
    protein_g: float = Field(ge=0, le=500)
    fat_g: float = Field(ge=0, le=500)
    confidence: Literal["low", "medium", "high"]


VISION_PROMPT = """Guarda questo piatto e stima i macronutrienti della porzione mostrata.

Rispondi SOLO con un oggetto JSON, senza testo intorno e senza blocchi di codice:
{"description": "...", "kcal": 0, "carb_g": 0, "protein_g": 0, "fat_g": 0, "confidence": "low|medium|high"}

- "description": gli alimenti che riconosci, in italiano, minuscolo, max 8 parole.
- i grammi si riferiscono alla porzione nella foto, non a 100 g.
- "confidence": "low" se la porzione è difficile da giudicare (piatto visto di taglio,
  niente riferimenti di scala, ingredienti coperti), "high" solo se è davvero chiara.
- Se nella foto non c'è cibo, usa description "nessun cibo riconosciuto" e valori 0."""


TEXT_ESTIMATE_PROMPT = """Qualcuno che corre ti descrive quello che ha mangiato. Stima i
macronutrienti di quella porzione.

Rispondi SOLO con un oggetto JSON, senza testo intorno e senza blocchi di codice:
{"description": "...", "kcal": 0, "carb_g": 0, "protein_g": 0, "fat_g": 0, "confidence": "low|medium|high"}

- "description": quello che ha mangiato, ripulito, in italiano, minuscolo, max 8 parole.
- i grammi si riferiscono alla porzione descritta, non a 100 g.
- se le quantità sono dichiarate ("80 g di pasta", "un piatto grande"), fidati e usa
  "high"; se la porzione è lasciata all'immaginazione ("un po' di riso"), stima una
  porzione normale e usa "low".
- Se il testo non descrive cibo, usa description "nessun cibo riconosciuto" e valori 0."""


def estimate_macros_from_text(description: str) -> MacroEstimate | None:
    """Macros for a meal the user typed out, or `None` on the same terms as the photo
    path below (unavailable, disabled, or still not valid JSON after one retry).

    Deliberately the *text* model, not the vision one: there is no image here, and the
    two roles are configured separately precisely so the expensive one is only paid for
    when a photograph is actually involved. Gated on a configured key rather than
    `photo_upload_enabled()` -- that switch exists because a photo of someone's kitchen
    is not a sentence about pasta, and turning it off must not take the typed path with
    it.
    """
    text = description.strip()
    if not text or _api_key() is None:
        return None

    messages: list[dict] = [
        {"role": "system", "content": TEXT_ESTIMATE_PROMPT},
        {"role": "user", "content": text},
    ]
    return _estimate_with_retry(os.getenv("LLM_TEXT_MODEL", DEFAULT_TEXT_MODEL), messages)


def _estimate_with_retry(model: str, messages: list[dict]) -> MacroEstimate | None:
    """The shared ladder behind both estimates: ask, parse, and on a malformed answer
    ask once more saying so.

    The retry exists because JSON-mode support is uneven across providers and a model
    that ignored `response_format` usually complies when told a second time. It is one
    retry, not a ladder: past that the honest move is to show the manual-entry form.
    """
    for attempt in range(2):
        raw = _post_chat(model, messages, max_tokens=400, json_object=True)
        if raw is None:
            return None
        parsed = _parse_json_object(raw)
        if parsed is not None:
            try:
                return MacroEstimate.model_validate(parsed)
            except ValidationError:
                logger.warning("%s returned an out-of-shape estimate: %r", model, parsed)
        if attempt == 0:
            messages = messages + [
                {"role": "assistant", "content": raw},
                {
                    "role": "user",
                    "content": (
                        "Non è JSON valido. Rispondi SOLO con l'oggetto JSON richiesto, "
                        "senza testo intorno."
                    ),
                },
            ]
    return None


def estimate_macros_from_photo(image_bytes: bytes, mime_type: str = "image/jpeg") -> MacroEstimate | None:
    """Macros for one plate, or `None` when the model is unavailable, disabled, or
    returned something that isn't a valid estimate after one retry (see
    `_estimate_with_retry`)."""
    if not photo_upload_enabled():
        return None

    data_url = f"data:{mime_type};base64,{base64.b64encode(image_bytes).decode('ascii')}"
    messages: list[dict] = [
        {
            "role": "user",
            "content": [
                {"type": "text", "text": VISION_PROMPT},
                {"type": "image_url", "image_url": {"url": data_url}},
            ],
        }
    ]
    return _estimate_with_retry(os.getenv("LLM_VISION_MODEL", DEFAULT_VISION_MODEL), messages)


# ---- the plan role ------------------------------------------------------------------

# Writing three weeks of structured sessions is a longer answer than a sentence, and it
# is asked for once per generation, not per screen: a slower call is fine, a truncated
# one is not.
DEFAULT_PLAN_TIMEOUT_S = 90.0
PLAN_MAX_TOKENS = 6000


def plan_model() -> str:
    return os.getenv("LLM_PLAN_MODEL") or os.getenv("LLM_TEXT_MODEL", DEFAULT_TEXT_MODEL)


def _plan_timeout() -> float:
    try:
        return float(os.getenv("LLM_PLAN_TIMEOUT_S", DEFAULT_PLAN_TIMEOUT_S))
    except ValueError:
        return DEFAULT_PLAN_TIMEOUT_S


def compose_plan(messages: list[dict]) -> str | None:
    """One turn of the plan conversation: the raw answer, or `None` when the model is
    unavailable. The brief, the checks and the retries live in `plan_generator` -- this
    stays a transport, like every other role here, and the numbers that bound the plan
    are never the model's (see `plan_skeleton.py`)."""
    return _post_chat(plan_model(), messages, max_tokens=PLAN_MAX_TOKENS, json_object=True, timeout=_plan_timeout())


DEFAULT_VARIANT_TIMEOUT_S = 45.0
VARIANT_MAX_TOKENS = 2000


def compose_session_variant(messages: list[dict]) -> str | None:
    """Single-session adaptation / variant completion."""
    return _post_chat(
        plan_model(),
        messages,
        max_tokens=VARIANT_MAX_TOKENS,
        json_object=True,
        timeout=DEFAULT_VARIANT_TIMEOUT_S,
    )


def parse_json_object(raw: str) -> dict | None:
    return _parse_json_object(raw)


class ChatResult(BaseModel):
    content: str | None
    cost_usd: float = 0.0
    prompt_tokens: int = 0
    completion_tokens: int = 0


def chat_with_usage(
    messages: list[dict], *, model: str | None = None, max_tokens: int = 1500, json_object: bool = False
) -> ChatResult | None:
    """One chat completion plus what it cost, for callers that run on a budget (the
    agents in `training_plan/agents`). `None` when no model is configured or the call
    failed -- same rule as the rest of this module.

    OpenRouter reports the real charge when asked (`usage.include`); a provider that does
    not leaves `cost_usd` at 0 and the token counts are what the budget can go on.
    """
    key = _api_key()
    if not key:
        return None
    payload: dict[str, Any] = {
        "model": model or os.getenv("LLM_AGENT_MODEL") or os.getenv("LLM_TEXT_MODEL", DEFAULT_TEXT_MODEL),
        "messages": messages,
        "max_tokens": max_tokens,
        "usage": {"include": True},
    }
    if json_object:
        payload["response_format"] = {"type": "json_object"}
    try:
        response = httpx.post(
            f"{_base_url()}/chat/completions",
            headers={"Authorization": f"Bearer {key}", "HTTP-Referer": "https://passo.local", "X-Title": "Passo agents"},
            json=payload,
            timeout=_timeout(),
        )
        response.raise_for_status()
        data = response.json()
    except Exception:  # noqa: BLE001 - degrade, never raise
        logger.warning("agent LLM call failed", exc_info=True)
        return None
    usage = data.get("usage") or {}
    try:
        content = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        content = None
    return ChatResult(
        content=content.strip() if isinstance(content, str) and content.strip() else None,
        cost_usd=float(usage.get("cost") or 0.0),
        prompt_tokens=int(usage.get("prompt_tokens") or 0),
        completion_tokens=int(usage.get("completion_tokens") or 0),
    )
