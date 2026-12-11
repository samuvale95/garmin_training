"use client";
import { CheckIcon as ActionCheck, PencilIcon as ActionEdit, SyncIcon as ActionSync } from "@/components/Icons";

import { CalendarIcon, CheckIcon, PencilIcon, TrashIcon } from "@/components/Icons";
import { WorkoutEditor } from "@/components/WorkoutEditor";
import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { PlanNavigation } from "@/components/Workspace";
import { Skeleton } from "@/components/motion/primitives";
import { useProgramDraft, useDraftMutation, useDeleteProgramDraft, useTrainingGoals, draftMessage, type ProgramDraft } from "@/lib/programDrafts";
import { usePlanListQuery } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";
import { dis } from "@/lib/disabled";
import { ApiError } from "@/lib/apiClient";
import { formatFullDate } from "@/lib/format";
import { sessionDurationMinutes, toDateKey } from "@/lib/sessionVisuals";
const SPORTS: Record<string,string> = { running:"Corsa", cycling:"Bici", swimming:"Nuoto", strength_training:"Forza", calisthenics:"Calisthenics", other:"Altro" };
const STATUS = { draft:"Bozza da completare", generating:"Generazione in corso", ready:"Bozza pronta per la revisione", failed:"Elaborazione non riuscita", active:"Programma attivato" };
export default function ProgramDraftPage() {
  const params=useParams<{id:string}>(); const query=useProgramDraft(params.id); useScreenReady(!query.isPending);
  return <div className="page stack" data-width="reading">
    <PageHeader backHref={`/week/programs/drafts/${params.id}`} />
    <div className="page-head" style={{ marginTop: 4, marginBottom: 6 }}>
      <div>
        <h1 className="page-title">{query.data ? query.data.name : "Revisione bozza"}</h1>
        <p className="page-sub">Controlla le sedute proposte prima di aggiungerle al calendario.</p>
      </div>
    </div>
    <PlanNavigation />
    {query.isPending ? <Skeleton height={220} /> : query.isError ? <div className="notice" data-tone="danger" role="alert"><p>La bozza non è disponibile. Riprova senza creare un secondo programma.</p><button className="btn" data-size="sm" data-track="draft.retry-read" {...dis(query.isFetching, "in_caricamento")} onClick={() => query.refetch()}><ActionSync className="action-symbol" aria-hidden="true" />Riprova</button></div> : query.data ? <DraftReview draft={query.data} refresh={() => query.refetch()} /> : <div className="notice" data-tone="info"><p>Bozza non trovata.</p></div>}
  </div>;
}
function DraftReview({draft,refresh}:{draft:ProgramDraft;refresh:()=>unknown}) {
 const router=useRouter();
 const goals=useTrainingGoals(); const programs=usePlanListQuery(); const edit=useDraftMutation("edit"), generate=useDraftMutation("generate"), validate=useDraftMutation("validate"), activate=useDraftMutation("activate"), delDraft=useDeleteProgramDraft();
 const [editing,setEditing]=useState<number|null>(null), [editingMeta,setEditingMeta]=useState(false), [acknowledgedToken,setAcknowledgedToken]=useState<string|null>(null), [confirmActivate,setConfirmActivate]=useState(false), [confirmDelete,setConfirmDelete]=useState(false), [activated,setActivated]=useState(false), [error,setError]=useState<string|null>(null), [stale,setStale]=useState(false), [saved,setSaved]=useState(false);
 const busy=edit.isPending||generate.isPending||validate.isPending||activate.isPending||delDraft.isPending;
 const immutable=draft.status==="generating"||draft.status==="active"||activated;
 const sessions=draft.sessions??[], dates=sessions.map(s=>s.date).sort(); const validation=draft.validation;
 const goal=goals.data?.goals.find(g=>g.id===draft.goal_id), target=programs.data?.plans.find(p=>p.id===draft.target_plan_id);
 const acknowledge=!!validation?.token&&acknowledgedToken===validation.token;
 const eligible=!!sessions.length&&!!validation?.token&&validation.status!=="conflict"&&!stale&&(validation.status!=="insufficient_data"||acknowledge);
 const weeks=new Map<string,{count:number;minutes:number;sports:Set<string>}>();
 for(const session of sessions){const day=new Date(`${session.date}T12:00:00`);day.setDate(day.getDate()-((day.getDay()+6)%7));const key=toDateKey(day),w=weeks.get(key)??{count:0,minutes:0,sports:new Set<string>()};w.count++;w.minutes+=sessionDurationMinutes(session);w.sports.add(SPORTS[session.sport]??session.sport);weeks.set(key,w);}
 async function act(action:"generate"|"validate"|"activate",body:unknown){if(busy)return;setError(null);setSaved(false);try{await({generate,validate,activate})[action].mutateAsync({id:draft.id,body});if(action==="activate")setActivated(true);setStale(false);setConfirmActivate(false);await refresh();}catch(err){setError(err instanceof Error?err.message:"Operazione non riuscita. La bozza è conservata.");if(err instanceof ApiError&&err.status===409){setStale(true);setConfirmActivate(false);await refresh();}}}
 async function patch(fields:Record<string,unknown>){if(busy)return;setError(null);setSaved(false);try{await edit.mutateAsync({id:draft.id,body:{expected_revision:draft.revision,...fields}});setEditing(null);setEditingMeta(false);setAcknowledgedToken(null);setConfirmActivate(false);setSaved(true);setStale(false);return true;}catch(err){setError(err instanceof Error?err.message:"Non è stato possibile salvare la modifica.");if(err instanceof ApiError&&err.status===409){setStale(true);await refresh();}return false;}}
 if(draft.status==="active"||activated)return <section className="ux-empty" role="status"><span className="program-status" data-active="true">Attivo</span><h2>Programma aggiunto al calendario</h2><p>Le sedute sono salvate in Passo. L’invio a Garmin Connect è automatico per le date da ieri ai prossimi 28 giorni; controlla lo stato in Programmi. L’orologio si sincronizza separatamente.</p><div className="ux-actions"><Link href={`/week${dates[0]?`?date=${dates[0]}`:""}`} className="ux-button" data-track="draft.open-calendar">Apri prima settimana</Link><Link href="/week/programs#programs-garmin" className="ux-button ux-button-primary" data-track="draft.garmin-status">Controlla invio Garmin</Link><Link href="/week/programs" className="ux-button" data-track="draft.later">Più tardi</Link></div></section>;
 return <><div className="program-topline"><h2 className="ux-section-title">{draft.name}</h2><span className="program-status">Bozza</span></div><p className="program-details">{draft.source==="ai"?"Creata con AI":"Importata da file"} · {STATUS[draft.status]} · revisione {draft.revision}</p><p className="ux-muted">{goal?`Contribuisce a: ${goal.name}.`:"Programma libero, senza obiettivo specifico."} {draft.mode==="new"?"Sarà aggiunto come nuovo programma.":`${draft.mode==="merge"?"Aggiunge sedute a":"Sostituisce"} ${target?.name??"il programma selezionato"}.`}</p>
 {dates.length>0&&<p className="draft-period"><strong>{formatFullDate(dates[0])} – {formatFullDate(dates.at(-1)!)}</strong><span>{sessions.length} sedute dettagliate</span></p>}
 {saved&&<p className="ux-notice" role="status">Bozza salvata. Ripeti la verifica dopo ogni modifica.</p>}
 {draft.status==="generating"&&<div className="ux-notice" role="status"><Skeleton height={8}/><h3>Creo le prossime sedute</h3><p>La richiesta è salvata. Puoi uscire e ritrovare il risultato in Programmi → Bozze.</p></div>}
 {(error||draft.error)&&<div className="ux-error" role="alert"><p>{error ?? (typeof draft.error === "string" ? draft.error : draft.error?.message)}</p>{stale&&<p>Il contesto o la revisione sono cambiati. Controlla le differenze aggiornate ed esegui una nuova verifica prima di attivare.</p>}</div>}
 <div className="ux-actions"><button className="ux-button" data-track="draft.edit-details" {...dis(busy||immutable,"in_caricamento")} onClick={()=>setEditingMeta(!editingMeta)}><ActionEdit className="action-symbol" aria-hidden="true" />Modifica bozza e vincoli</button>{draft.source==="ai"&&<button className="ux-button ux-button-primary" data-track="draft.generate" {...dis(busy||immutable,"in_caricamento")} onClick={()=>act("generate",{expected_revision:draft.revision})}>{generate.isPending?"Avvio generazione…":sessions.length?"Rigenera una proposta":"Genera una bozza"}</button>}</div>
 {editingMeta&&<DraftMetadata key={draft.revision} draft={draft} goals={goals.data?.goals.map(g=>({id:g.id,name:g.name}))??[]} busy={busy} onSave={patch} onCancel={()=>setEditingMeta(false)}/>}
 {draft.source==="ai"&&<details className="ux-disclosure"><summary>Contesto e indicazioni usati</summary><p className="ux-muted">Tutti i programmi attivi sono letti dal servizio. I vincoli obbligatori sono controllati anche senza AI.</p>{Object.entries(draft.inputs).filter(([,v])=>v!=null&&v!=="").map(([key,value])=><p className="program-details" key={key}>{({user_prompt:"Preferenze",start_date:"Inizio richiesto",sports:"Sport",available_days:"Giorni disponibili",max_daily_minutes:"Minuti al giorno",max_sessions_per_day:"Sedute al giorno"}as Record<string,string>)[key]??key}: {Array.isArray(value)?value.join(", "):String(value)}</p>)}<p className="ux-muted">Solo le date mostrate nell’anteprima hanno sedute dettagliate e verranno aggiunte al calendario.</p></details>}
 <h3 className="ux-section-title icon-heading"><CalendarIcon aria-hidden="true" />Sedute proposte</h3>{!sessions.length?<div className="ux-empty"><h3>{draft.source==="ai"?"Pronta per la generazione":"Controlla il contenuto importato"}</h3><p>{draft.source==="ai"?"Genera le sedute da rivedere. Il calendario attivo resta invariato.":"Correggi il file dalla modifica bozza, poi verifica il contenuto."}</p></div>:<><div className="draft-week-summaries">{[...weeks.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([date,w])=><div key={date}><strong>Dal {formatFullDate(date)}</strong><span>{w.count} sedute · {Math.round(w.minutes)} min previsti</span><small>{[...w.sports].join(", ")}</small></div>)}</div><ol className="draft-session-list">{sessions.map((session,index)=><li key={`${index}-${session.id??session.date}`}><div><p className="program-details">{formatFullDate(session.date)} · {SPORTS[session.sport]??session.sport}{session.date<toDateKey(new Date())?" · Data passata":""}</p><strong>{session.title}</strong><p className="program-details">{Math.round(sessionDurationMinutes(session))} min previsti</p></div><button className="ux-button" data-track="draft.edit-session" {...dis(busy||immutable,"in_caricamento")} onClick={()=>setEditing(index)}><PencilIcon aria-hidden="true" /> Modifica</button>{editing===index&&<WorkoutEditor key={`${draft.revision}-${index}`} mode="draft" draftKey={`${draft.id}-${index}`} session={session} busy={busy} onCancel={()=>setEditing(null)} onSave={async updated=>(await patch({sessions:sessions.map((s,i)=>i===index?updated:s)})) ?? false}/>}</li>)}</ol></>}
 <section className="draft-validation" aria-label="Compatibilità e impatto"><h3 className="ux-section-title icon-heading"><CheckIcon aria-hidden="true" />Compatibilità con il calendario</h3><p className="ux-muted">La verifica considera tutti i programmi attivi e la disponibilità dichiarata. I filtri del calendario non disattivano un programma.</p>{validation?<><h4>{validation.status==="compatible"?"Compatibile con i vincoli verificati":validation.status==="conflict"?"Conflitto da risolvere":"Dati insufficienti per una verifica completa"}</h4>{validation.reviewed_on&&<p className="program-details">Verificato il {new Date(validation.reviewed_on).toLocaleString("it-IT")}</p>}<div className="draft-impact"><span><strong>{validation.impact.added.length}</strong>Aggiunte</span><span><strong>{validation.impact.removed.length}</strong>Rimozioni</span><span><strong>{validation.impact.preserved.length}</strong>Mantenute</span></div>{!!validation.conflicts?.length&&<div className="ux-error" role="alert"><strong>Prima di attivare</strong><ul>{validation.conflicts.map((c,i)=><li key={i}>{draftMessage(c)}</li>)}</ul></div>}{!!validation.warnings?.length&&<div className="ux-notice"><strong>Da controllare</strong><ul>{validation.warnings.map((w,i)=><li key={i}>{draftMessage(w)}</li>)}</ul></div>}{!!validation.missing_data?.length&&<div className="ux-notice"><strong>Informazioni mancanti</strong><ul>{validation.missing_data.map((m,i)=><li key={i}>{m}</li>)}</ul></div>}{validation.status==="insufficient_data"&&<label className="ux-check"><input type="checkbox" checked={acknowledge} onChange={e=>setAcknowledgedToken(e.target.checked?validation.token:null)} data-track="draft.acknowledge-limits"/>Ho letto quali dati mancano e quali controlli non sono stati completati.</label>}</>:<p className="ux-notice">Bozza non ancora verificata. Ripeti la verifica dopo ogni modifica.</p>}
 <div className="ux-actions"><button className="ux-button" data-track="draft.validate" {...dis(busy||immutable||!sessions.length,"in_caricamento")} onClick={()=>act("validate",{expected_revision:draft.revision})}>{validate.isPending?"Verifico…":"Verifica compatibilità"}</button><button className="ux-button ux-button-primary" data-track="draft.activate-preview" {...dis(busy||!eligible||immutable,busy?"in_caricamento":"revisione_necessaria")} onClick={()=>setConfirmActivate(true)}>{draft.mode==="new"?"Attiva programma":"Applica modifiche"}</button></div>
 {confirmActivate&&<div className="ux-notice" role="dialog" aria-modal="false" aria-labelledby="activate-title"><h4 id="activate-title">{draft.mode==="replace"?`Sostituire “${target?.name??"il programma selezionato"}”?`:draft.mode==="merge"?`Aggiungere a “${target?.name??"il programma selezionato"}”?`:`Attivare “${draft.name}”?`}</h4><p>{validation?.impact.added.length} sedute aggiunte, {validation?.impact.removed.length} rimosse, {validation?.impact.preserved.length} mantenute. Le attività svolte e le sedute protette vengono preservate. Dopo l’attivazione, l’invio a Garmin Connect parte automaticamente per le date da ieri ai prossimi 28 giorni.</p><div className="ux-actions"><button className="ux-button ux-button-primary" data-track="draft.activate-confirm" {...dis(busy||!eligible,"in_caricamento")} onClick={()=>act("activate",{expected_revision:draft.revision,validation_token:validation?.token,acknowledge_insufficient_data:acknowledge})}>{activate.isPending?"Attivo…":"Conferma attivazione"}</button><button className="ux-button" data-track="draft.activate-cancel" {...dis(busy,"in_caricamento")} onClick={()=>setConfirmActivate(false)}>Annulla</button></div></div>}</section>  <div className="ux-actions" style={{ marginTop: 24 }}>
    <Link className="ux-button" href="/week/programs" data-track="draft.save-exit">Torna ai programmi</Link>
    <button
      className="ux-button"
      style={{ color: "var(--danger)" }}
      data-track="draft.delete"
      {...dis(busy, "in_caricamento")}
      onClick={() => setConfirmDelete(true)}
    >
      <TrashIcon aria-hidden="true" />
      Elimina bozza
    </button>
  </div>

  {confirmDelete && (
    <div className="ux-notice" role="dialog" aria-modal="false" aria-labelledby="delete-draft-title" style={{ marginTop: 14 }}>
      <h4 id="delete-draft-title">Eliminare la bozza “{draft.name}”?</h4>
      <p>Questa bozza e le sue sedute proposte verranno eliminate definitivamente. Il calendario non verrà modificato.</p>
      <div className="ux-actions">
        <button
          className="ux-button"
          style={{ background: "var(--danger)", color: "var(--ink-inverse)" }}
          {...dis(busy, "in_caricamento")}
          onClick={async () => {
            await delDraft.mutateAsync(draft.id);
            router.push("/week/programs");
          }}
        >
          {delDraft.isPending ? "Elimino…" : "Conferma eliminazione"}
        </button>
        <button className="ux-button" onClick={() => setConfirmDelete(false)}>Annulla</button>
      </div>
    </div>
  )}
</>;
}
function DraftMetadata({draft,goals,busy,onSave,onCancel}:{draft:ProgramDraft;goals:Array<{id:string;name:string}>;busy:boolean;onSave:(f:Record<string,unknown>)=>void;onCancel:()=>void}){
 const[name,setName]=useState(draft.name),[goal,setGoal]=useState(draft.goal_id??""),[yaml,setYaml]=useState(draft.original_yaml??""),[prompt,setPrompt]=useState(String(draft.inputs.user_prompt??""));
 return <form className="program-card program-form" onSubmit={e=>{e.preventDefault();onSave({name:name.trim(),goal_id:goal||null,inputs:{...draft.inputs,user_prompt:prompt},...(draft.source==="import" && yaml !== (draft.original_yaml ?? "") ? {original_yaml:yaml}:{})});}}><label className="ux-field">Nome<input value={name} required onChange={e=>setName(e.target.value)}/></label><label className="ux-field">Obiettivo<select value={goal} onChange={e=>setGoal(e.target.value)}><option value="">Programma libero</option>{goals.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>{draft.source==="import"?<label className="ux-field">Contenuto YAML<textarea value={yaml} onChange={e=>setYaml(e.target.value)} rows={12}/></label>:<label className="ux-field">Preferenze<textarea value={prompt} onChange={e=>setPrompt(e.target.value)} rows={4}/></label>}<p className="ux-muted">Dopo una modifica alla disponibilità o alla bozza, esegui una nuova verifica.</p><Link className="ux-button" href="/week/programs?availability=1" data-track="draft.availability">Rivedi disponibilità</Link><div className="ux-actions"><button className="ux-button ux-button-primary" data-track="draft.save-metadata" {...dis(busy,"in_caricamento")}><ActionCheck className="action-symbol" aria-hidden="true" />Salva bozza</button><button type="button" className="ux-button" data-track="draft.cancel-metadata" onClick={onCancel} {...dis(busy,"in_caricamento")}>Annulla</button></div></form>;
}
