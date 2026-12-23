"use client"
// SHARED quote form (React / Next client component). Dependency-free: React only, no Tailwind plugin, no icon lib.
// Style hooks: pass `classes` to restyle, or leave defaults (plain Tailwind utility strings, harmless without Tailwind).
//
// Posts CANONICAL field names only (see quoteSpec.ts). Hard rules baked in:
//   - NO signature / signed-date / initials field anywhere (host ruling 2026-11-21).
//   - yn_* answers are radio pairs with NO default: an unanswered question is posted as '' and stored blank, never 'No'
//     (sanitizeYn() runs before every submit; validateQuote() blocks a blank when ynRequired is true).
//   - Hidden groups (fein, physicalCounty, unselected yn questions) are not posted at all.
//   - Trade-specific preface questions post as `_info_<name>` (map_quote_125.py skips that prefix; the lead keeps them).
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  YES_NO, ENTITY_TYPES, TRADE_TYPES, US_STATE_CODES, GL_EACH_OCCURRENCE, GL_GENERAL_AGGREGATE, GL_PRODUCTS_COMPOPS,
  GL_PERSONAL_ADV, GL_RENTED_PREMISES, GL_MEDICAL_EXPENSE, LOSS_LINES, OTHER_COVERAGES, SAFETY_ELEMENTS, POOL_FEATURES,
  RENT_EQUIPMENT_TYPES, TERMINATION_REASONS, YN_QUESTIONS, GENERAL_DETAILS, QUESTIONS_WITH_EXPLAIN, EXPLAIN_MAX,
  EXPLAIN_DEFAULT_MAX, MAX_LEN, SELECT_OPTIONS, detailName, emptyQuote, fieldsFor, ynKeysFor, resolveOptions,
  sanitizeYn, validateQuote, oneYearAfter, labelFor, ALWAYS_REQUIRED, type Flat, type QuoteOptions,
} from '@/lib/quote/quoteSpec'
import { PARTIAL_MESSAGE, statusFields } from '@/lib/quote/partial'
import { loadQuoteDraft, saveQuoteDraft, clearQuoteDraft, draftHasRealAnswer, type QuoteDraft } from '@/lib/quote/quoteDraft'

export interface PrefaceQuestion {
  /** posted as `_info_<name>` */
  name: string
  label: string
  type?: 'text' | 'textarea' | 'select' | 'radio'
  options?: string[]
  required?: boolean
}

export interface LegacyQuestion {
  /** posted under EXACTLY this name (a name the site already posted before the port) */
  name: string
  label: string
  type?: 'text' | 'number' | 'date' | 'textarea' | 'select' | 'checks'
  options?: string[]
  /** checks only: values ticked on first render */
  defaultChecked?: string[]
}

export interface QuoteFormProps {
  /** Pre-port field names kept verbatim: extra inputs posted under their own names (optional, never required). */
  legacyQuestions?: LegacyQuestion[]
  /** Derive pre-port names from the canonical answers (called with the sanitised canonical data); results are posted as-is. */
  deriveLegacy?: (data: Flat) => Record<string, string>
  /** Netlify form name / form-name value (CCA: 'quote-request'; most Josh trade sites: 'quote'). */
  formName: string
  /** Human trade name shown in headings, e.g. 'Roll-Off Dumpster'. */
  tradeName: string
  /** Where to POST. Next sites with quote-route.ts: '/api/quote-request'. Sites posting straight to the lead webhook: its URL. */
  endpoint: string
  /** 'urlencoded' (default; Netlify/route style) or 'json' (webhook style). */
  format?: 'urlencoded' | 'json'
  /** json format only: Netlify Forms fallback path (e.g. '/__forms.html'). Used when the webhook does not answer {ok:true, stored!==false}
   *  (the leads webhook answers 200 {ok:true,stored:false} when it drops a body, so a bare 2xx is not acceptance). */
  netlifyFallback?: string
  /** Extra constant keys sent with every post, e.g. { form_name: 'quote', source: 'rolloffdumpsterinsurance.com' } (json) . */
  extraFields?: Record<string, string>
  /** Heavy-group switches, see quoteSpec.ts QuoteOptions. */
  options?: QuoteOptions
  /** Options for the tradeType select (default: CCA contractor list). Pass the trade's own classes. */
  tradeTypeOptions?: string[]
  /** Preface slot: any node rendered above the standard questions (intro copy, trust badges). */
  preface?: React.ReactNode
  /** Preface questions specific to the trade (posted as `_info_<name>`). */
  prefaceQuestions?: PrefaceQuestion[]
  /** Attribution (default true): hidden `traffic_source` + `landing_url`, same derivation as the old AeoFields component.
   *  Set false only for a site that never had AeoFields. Filled client-side after mount (SSR-safe). */
  attribution?: boolean
  /** Prefill (e.g. { tradeType: 'Roll-off dumpster rental' }). */
  defaults?: Partial<Flat>
  /** Field names never saved to the device draft and never included in a partial send
   *  (host rule 2026-12-23-036: SSN, driver licence, DOB, FEIN, bank). Default ['fein']. */
  sensitiveKeys?: string[]
  successMessage?: string
  errorMessage?: string
  onSuccess?: () => void
  classes?: Partial<typeof DEFAULT_CLASSES>
}

const DEFAULT_CLASSES = {
  form: 'space-y-8',
  section: 'space-y-4',
  heading: 'text-lg font-semibold',
  grid: 'grid md:grid-cols-2 gap-4',
  label: 'block text-sm font-medium mb-1',
  input: 'w-full px-3 py-2 border border-gray-300 rounded-md',
  error: 'text-sm text-red-600',
  legend: 'text-sm font-medium mb-1',
  option: 'flex items-center gap-2 text-sm',
  button: 'px-6 py-3 rounded-md font-semibold bg-gray-900 text-white disabled:opacity-50',
  ok: 'p-4 rounded-md bg-green-50 text-green-800',
  bad: 'p-4 rounded-md bg-red-50 text-red-800',
  detail: 'mt-2 grid md:grid-cols-2 gap-3 pl-4 border-l-2 border-gray-300',
  // partial-save additions (josh-sms mail 2026-12-23-042): the plain second button sits IN FLOW
  // after the contact section and again at the bottom — not floating over the fields; >= 44 px.
  partialButton: 'w-full min-h-[44px] px-6 py-3 rounded-md font-semibold border border-gray-400 bg-white text-gray-900 disabled:opacity-50',
  resumeBox: 'p-4 rounded-md border border-gray-300 text-sm',
  resumeButton: 'px-4 py-2 rounded-md border border-gray-400 font-semibold text-sm',
}

export function QuoteForm(props: QuoteFormProps) {
  const C = { ...DEFAULT_CLASSES, ...props.classes }
  const opts = resolveOptions({ ...props.options, ...(props.tradeTypeOptions ? { tradeTypeOptions: props.tradeTypeOptions } : {}) })
  const ynKeys = ynKeysFor(opts)
  const prefaceQs = props.prefaceQuestions ?? []
  const [v, setV] = useState<Flat>(() => ({ ...emptyQuote(), ...(props.defaults as Flat) }))
  const [pf, setPf] = useState<Record<string, string>>({})
  const legacyQs = props.legacyQuestions ?? []
  const legacyInit = () => Object.fromEntries(legacyQs.filter(q => q.type === 'checks' && q.defaultChecked).map(q => [q.name, (q.defaultChecked ?? []).join(', ')]))
  const [lg, setLg] = useState<Record<string, string>>(legacyInit)
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<'idle' | 'ok' | 'bad'>('idle')
  const [message, setMessage] = useState('')
  // Partial-send + on-device draft (partial-save rollout, host mail 2026-12-23-036): the
  // visitor can send what they have (a name plus a phone or an email) and answers are saved
  // on this device as they go, expiring after 30 days and cleared after a full submit.
  const sensitive = props.sensitiveKeys ?? ['fein'] // never drafted, never in a partial (host rule)
  // Per-button partial result (josh-sms mail 2026-12-23-044): the outcome shows directly under
  // the button that was pressed - success and failure - never at the far end of the page.
  const [partialBtn, setPartialBtn] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [partialResult, setPartialResult] = useState<{ ok: boolean; text: string } | null>(null)
  const initialCoverage = useRef(v.coverageTypes ?? '') // the preselected default, for 044's marking
  const [feinRestoreNote, setFeinRestoreNote] = useState(false) // a restore happened: FEIN was not saved
  const [resume, setResume] = useState<QuoteDraft | null>(null)
  const [resumeOpen, setResumeOpen] = useState(false)
  const hydrated = useRef(false) // autosave stays off until the restore decision was made
  // FIX 1 (josh-sms mail 2026-12-23-061): a result that opens just below the screen edge is never
  // seen. After a result appears, scroll each result box into view - block nearest (a visible box
  // is not moved), with scroll margin for the fixed header above and the round phone button below.
  // Honors prefers-reduced-motion (auto instead of smooth).
  const partialResultRef = useRef<HTMLDivElement | null>(null)
  const partialResultBottomRef = useRef<HTMLDivElement | null>(null)
  const pressedPartial = useRef<'top' | 'bottom' | null>(null) // which button was pressed
  useEffect(() => {
    if (!partialResult) return
    let behavior: ScrollBehavior = 'smooth'
    try {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) behavior = 'auto'
    } catch { /* keep smooth */ }
    // FIX 1 (josh-sms mail 2026-12-23-061): bring ONLY the pressed button's result into view.
    // Scrolling both boxes walks the viewport to the last one and leaves the first unseen.
    const el = pressedPartial.current === 'bottom' ? partialResultBottomRef.current : partialResultRef.current
    el?.scrollIntoView({ block: 'nearest', behavior })
  }, [partialResult])
  // Attribution (old AeoFields): traffic_source = utm_source | ref | referrer hostname | 'direct'; landing_url = full href. Client-only.
  const attribution = props.attribution !== false
  const attr = useRef({ traffic_source: '', landing_url: '' })
  const [attrVals, setAttrVals] = useState(attr.current)
  useEffect(() => {
    if (!attribution) return
    try {
      const p = new URLSearchParams(window.location.search)
      let src = p.get('utm_source') || p.get('ref') || ''
      if (!src && document.referrer) { try { src = new URL(document.referrer).hostname } catch { src = document.referrer } }
      if (!src) src = 'direct'
      attr.current = { traffic_source: src, landing_url: window.location.href }
      setAttrVals(attr.current)
    } catch { /* attribution is best-effort, never blocks the form */ }
  }, [attribution])

  const errors = useMemo(() => validateQuote(sanitizeYn(v), new Date(), opts), [v, props.options, props.tradeTypeOptions]) // eslint-disable-line react-hooks/exhaustive-deps
  const pfErrors: Record<string, string> = {}
  for (const q of prefaceQs) if (q.required && !(pf[q.name] ?? '').trim()) pfErrors[`_info_${q.name}`] = `${q.label} is required`

  // ---- partial gate: a name plus a phone or an email, with something still missing
  const nameGiven = (v.firstName ?? '').trim() !== '' && (v.lastName ?? '').trim() !== ''
  const contactTyped = (v.phone ?? '').trim() !== '' || (v.email ?? '').trim() !== ''
  const emailInvalid = (v.email ?? '').trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((v.email ?? '').trim())
  const requiredScalars = useMemo(() => {
    const set = new Set(ALWAYS_REQUIRED)
    if (opts.physicalCounty) set.add('physicalCounty')
    if (opts.fein && opts.feinRequired) set.add('fein')
    return set
  }, [opts])
  // Fields the form rendered that a COMPLETE submission would still need, empty so far.
  // Trigger-gated fields count only once their trigger is answered Yes.
  const missingKeys = useMemo(() => {
    const yes = (k: string) => (v[`yn_${k}`] ?? '') === 'Yes'
    const ynSet = new Set(ynKeysFor(opts).map(k => `yn_${k}`))
    const ynTrig: Record<string, string> = {}
    for (const k of QUESTIONS_WITH_EXPLAIN) ynTrig[`ynExplain_${k}`] = k
    for (const [q, fs] of Object.entries(GENERAL_DETAILS)) for (const f of fs) ynTrig[detailName(q, f.key)] = q
    for (const r of [...TERMINATION_REASONS.map(t => t.key), 'conditionCorrected']) ynTrig[`general_coverageTerminated__${r}`] = 'coverageTerminated'
    ynTrig['general_coverageTerminated__conditionCorrectedDescription'] = 'coverageTerminated'
    ynTrig['safetyProgramElements'] = 'safetyProgramsExist'
    ynTrig['safetyOtherText'] = 'safetyProgramsExist'
    for (const k of ['athleticSportDescription', 'athleticContactSport', 'athleticSponsorshipExtent', 'athleticTeamAgeGroup']) ynTrig[k] = 'athleticTeams'
    ynTrig['poolConstruction'] = 'swimmingPool'
    ynTrig['poolSafetyFeatures'] = 'swimmingPool'
    ynTrig['rentEquipmentTypes'] = 'rentOrLoanEquipment'
    ynTrig['rentEquipmentInstructionGiven'] = 'rentOrLoanEquipment'
    ynTrig['leaseEmployeesWorkersCompCarried'] = 'leaseEmployees'
    const trig: Record<string, string> = {
      subsCarryInsurance: 'usesSubcontractors',
      workSubcontractedDescription: 'usesSubcontractors',
      currentCarrier: 'currentlyInsured',
      currentPolicyExpiration: 'currentlyInsured',
    }
    for (const k of ['lossCount', 'lossLineOfBusiness', 'lossDate', 'lossDescription', 'lossHistoryStatus', 'lossAmountPaid', 'lossAmountReserved', 'lossSubrogation', 'lossAdditional']) trig[k] = 'lossesLast3Years'
    const out: string[] = []
    for (const f of fieldsFor(opts)) {
      if ((v[f] ?? '').trim() !== '') continue
      if (f.startsWith('otherCoverageDetail_')) continue // optional detail boxes
      if (f === 'notes' || f === 'dba' || f === 'website' || f === 'sicCode' || f === 'naicsCode' || f === 'contactTitle' || f === 'currentLimits' || f === 'currentPremium' || f === 'currentPolicyExpiration' || f === 'currentCarrier') continue // optional
      const isYn = ynSet.has(f)
      const isScalarReq = requiredScalars.has(f) || (trig[f] !== undefined && v[trig[f]] === 'Yes')
      const isYnFollowUp = ynTrig[f] !== undefined && yes(ynTrig[f])
      if (isYn || isScalarReq || isYnFollowUp) out.push(f)
    }
    return out
  }, [v, opts, requiredScalars])
  const hasAnyAnswer =
    fieldsFor(opts).some(f => f !== 'coverageTypes' && (v[f] ?? '').trim() !== '') || // coverageTypes is prefilled, not an answer
    Object.values(lg).some(x => (x ?? '').trim() !== '') || Object.values(pf).some(x => (x ?? '').trim() !== '')
  const canPartial = nameGiven && contactTyped && !emailInvalid && missingKeys.length > 0

  // ---- draft restore: "continue where you left off" (loadQuoteDraft drops drafts older than
  // 30 days). The visitor chooses; autosave stays off until they do, so their choice is respected.
  useEffect(() => {
    const d = loadQuoteDraft()
    if (d && draftHasRealAnswer(d.data)) {
      setResume(d)
      setResumeOpen(true)
      return
    }
    hydrated.current = true
  }, [])
  // Save the answers on every change. Sensitive keys are never saved (host rule); the draft
  // expires after 30 days (checked on load) and is cleared after a full submit.
  useEffect(() => {
    if (!hydrated.current || status === 'ok') return
    const flat: Record<string, string> = {}
    for (const [k, val] of Object.entries(v)) flat[k] = val ?? ''
    for (const [k, val] of Object.entries(pf)) flat[`_info_${k}`] = val ?? ''
    for (const [k, val] of Object.entries(lg)) flat[`legacy_${k}`] = val ?? ''
    saveQuoteDraft(flat, sensitive)
  }, [v, pf, lg, status]) // eslint-disable-line react-hooks/exhaustive-deps

  const continueDraft = () => {
    if (resume) {
      const nextV: Record<string, string> = { ...v }
      const nextPf: Record<string, string> = { ...pf }
      const nextLg: Record<string, string> = { ...lg }
      for (const [k, val] of Object.entries(resume.data)) {
        if (k.startsWith('_info_')) nextPf[k.slice(6)] = val
        else if (k.startsWith('legacy_')) nextLg[k.slice(7)] = val
        else if (k in nextV) nextV[k] = val
      }
      setV(nextV as Flat); setPf(nextPf); setLg(nextLg)
      setFeinRestoreNote(true) // sensitive values were never saved: the visitor must type them again
    }
    setResumeOpen(false)
    setResume(null)
    hydrated.current = true
  }
  const startOver = () => {
    clearQuoteDraft()
    setResumeOpen(false)
    setResume(null)
    hydrated.current = true
  }

  const set = (name: string, value: string) => {
    setPartialBtn(s => (s === 'sent' ? 'idle' : s)) // an answer changed: the Sent state re-arms
    setV(prev => ({
      ...prev,
      [name]: value,
      ...(name === 'businessStartDate' ? { yearBusinessStarted: value.slice(0, 4) } : {}),
    }))
  }
  const touch = (name: string) => setTouched(t => ({ ...t, [name]: true }))
  const err = (name: string) => (touched[name] ? errors[name] ?? pfErrors[name] : undefined)
  const yes = (k: string) => v[`yn_${k}`] === 'Yes'

  // ---- tiny field helpers (all fields are controlled; names are the canonical ones)
  const Err = ({ n }: { n: string }) => (err(n) ? <p className={C.error} role="alert">{err(n)}</p> : null)
  const text = (name: string, label: string, o: { required?: boolean; type?: string; ph?: string } = {}) => (
    <div key={name}>
      <label htmlFor={`f-${name}`} className={C.label}>{label}{o.required === false ? '' : ' *'}</label>
      <input id={`f-${name}`} name={name} type={o.type ?? 'text'} value={v[name] ?? ''} placeholder={o.ph}
        maxLength={MAX_LEN[name]} className={C.input}
        onChange={e => set(name, e.target.value)} onBlur={() => touch(name)} />
      <Err n={name} />
    </div>
  )
  const area = (name: string, label: string, max?: number, required = true) => (
    <div key={name}>
      <label htmlFor={`f-${name}`} className={C.label}>{label}{required ? ' *' : ''}</label>
      <textarea id={`f-${name}`} name={name} rows={3} maxLength={max} value={v[name] ?? ''} className={C.input}
        onChange={e => set(name, e.target.value)} onBlur={() => touch(name)} />
      <Err n={name} />
    </div>
  )
  const select = (name: string, label: string, options: string[], required = true) => (
    <div key={name}>
      <label htmlFor={`f-${name}`} className={C.label}>{label}{required ? ' *' : ''}</label>
      <select id={`f-${name}`} name={name} value={v[name] ?? ''} className={C.input}
        onChange={e => { set(name, e.target.value); touch(name) }}>
        <option value="">Select</option>
        {options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
      <Err n={name} />
    </div>
  )
  // Radio pair with NO default checked: unanswered stays ''.
  const radio = (name: string, label: string, options: string[] = YES_NO, required = true) => (
    <fieldset key={name}>
      <legend className={C.legend}>{label}{required ? ' *' : ''}</legend>
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        {options.map(o => (
          <label key={o} className={C.option}>
            <input type="radio" name={name} value={o} checked={v[name] === o}
              onChange={() => { set(name, o); touch(name) }} />
            {o}
          </label>
        ))}
      </div>
      <Err n={name} />
    </fieldset>
  )
  const checks = (name: string, label: string, options: string[]) => {
    const picked = v[name] ? v[name].split(', ') : []
    const toggle = (o: string) => {
      const next = picked.includes(o) ? picked.filter(p => p !== o) : [...picked, o]
      set(name, options.filter(x => next.includes(x)).join(', ')); touch(name)
    }
    return (
      <fieldset key={name}>
        <legend className={C.legend}>{label} *</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          {options.map(o => (
            <label key={o} className={C.option}>
              <input type="checkbox" checked={picked.includes(o)} onChange={() => toggle(o)} />{o}
            </label>
          ))}
        </div>
        <Err n={name} />
      </fieldset>
    )
  }

  const prefaceField = (q: PrefaceQuestion) => {
    const name = `_info_${q.name}`
    const val = pf[q.name] ?? ''
    const setP = (x: string) => { setPf(p => ({ ...p, [q.name]: x })); touch(name) }
    const lab = `${q.label}${q.required ? ' *' : ''}`
    if (q.type === 'select')
      return (<div key={name}><label className={C.label} htmlFor={`f-${name}`}>{lab}</label>
        <select id={`f-${name}`} name={name} className={C.input} value={val} onChange={e => setP(e.target.value)}>
          <option value="">Select</option>{(q.options ?? []).map(o => <option key={o}>{o}</option>)}</select><Err n={name} /></div>)
    if (q.type === 'radio')
      return (<fieldset key={name}><legend className={C.legend}>{lab}</legend>
        <div className="flex flex-wrap gap-x-6">{(q.options ?? YES_NO).map(o => (
          <label key={o} className={C.option}><input type="radio" name={name} checked={val === o} onChange={() => setP(o)} />{o}</label>))}</div><Err n={name} /></fieldset>)
    if (q.type === 'textarea')
      return (<div key={name}><label className={C.label} htmlFor={`f-${name}`}>{lab}</label>
        <textarea id={`f-${name}`} name={name} rows={3} className={C.input} value={val} onChange={e => setP(e.target.value)} /><Err n={name} /></div>)
    return (<div key={name}><label className={C.label} htmlFor={`f-${name}`}>{lab}</label>
      <input id={`f-${name}`} name={name} className={C.input} value={val} onChange={e => setP(e.target.value)} onBlur={() => touch(name)} /><Err n={name} /></div>)
  }

  // pre-port names, optional, posted verbatim (checks join every ticked value with ', ')
  const legacyField = (q: LegacyQuestion) => {
    const val = lg[q.name] ?? ''
    const setL = (x: string) => setLg(p => ({ ...p, [q.name]: x }))
    const id = `f-legacy-${q.name}`
    if (q.type === 'checks') {
      const picked = val ? val.split(', ') : []
      return (<fieldset key={q.name}><legend className={C.legend}>{q.label}</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-1">{(q.options ?? []).map(o => (
          <label key={o} className={C.option}><input type="checkbox" name={q.name} value={o} checked={picked.includes(o)}
            onChange={() => { const n = picked.includes(o) ? picked.filter(x => x !== o) : [...picked, o]; setL((q.options ?? []).filter(x => n.includes(x)).join(', ')) }} />{o}</label>))}</div></fieldset>)
    }
    if (q.type === 'select')
      return (<div key={q.name}><label className={C.label} htmlFor={id}>{q.label}</label>
        <select id={id} name={q.name} className={C.input} value={val} onChange={e => setL(e.target.value)}>
          <option value="">Select</option>{(q.options ?? []).map(o => <option key={o}>{o}</option>)}</select></div>)
    if (q.type === 'textarea')
      return (<div key={q.name}><label className={C.label} htmlFor={id}>{q.label}</label>
        <textarea id={id} name={q.name} rows={3} className={C.input} value={val} onChange={e => setL(e.target.value)} /></div>)
    return (<div key={q.name}><label className={C.label} htmlFor={id}>{q.label}</label>
      <input id={id} name={q.name} type={q.type ?? 'text'} className={C.input} value={val} onChange={e => setL(e.target.value)} /></div>)
  }

  const copyMailing = () =>
    setV(p => ({ ...p, physicalAddress: p.address.slice(0, MAX_LEN.physicalAddress), physicalCity: p.city.slice(0, MAX_LEN.physicalCity), physicalState: p.state, physicalZip: p.zip }))

  // ---- yn block with its follow-ups (explain box / structured detail / yes-triggered selections)
  const ynBlock = (key: string) => {
    const q = YN_QUESTIONS.find(x => x.key === key)!
    const out: React.ReactNode[] = [radio(`yn_${key}`, q.label, YES_NO, opts.ynRequired)]
    if (yes(key)) {
      if (QUESTIONS_WITH_EXPLAIN.includes(key))
        out.push(<div key={`x-${key}`}>{area(`ynExplain_${key}`, 'Please explain', EXPLAIN_MAX[key] ?? EXPLAIN_DEFAULT_MAX)}</div>)
      if (GENERAL_DETAILS[key])
        out.push(<div key={`d-${key}`} className={C.detail}>{GENERAL_DETAILS[key].map(f =>
          text(detailName(key, f.key), f.label, { type: f.kind === 'date' ? 'date' : 'text' }))}</div>)
      if (key === 'coverageTerminated')
        out.push(<div key="ct" className={C.detail}>
          <p className={C.legend}>Why was coverage terminated? (tick at least one) *</p>
          {[...TERMINATION_REASONS, { key: 'conditionCorrected', label: 'Condition Corrected' }].map(r => {
            const n = `general_coverageTerminated__${r.key}`
            return <label key={r.key} className={C.option}><input type="checkbox" checked={v[n] === 'Yes'}
              onChange={e => { set(n, e.target.checked ? 'Yes' : ''); touch('general_coverageTerminated__nonPayment') }} />{r.label}</label>
          })}
          <Err n="general_coverageTerminated__nonPayment" />
          {v.general_coverageTerminated__conditionCorrected === 'Yes' &&
            text('general_coverageTerminated__conditionCorrectedDescription', 'Describe how the condition was corrected')}
        </div>)
      if (key === 'safetyProgramsExist') {
        out.push(<div key="sp">{checks('safetyProgramElements', 'Safety program elements', SAFETY_ELEMENTS)}</div>)
        if ((v.safetyProgramElements ?? '').split(', ').includes('Other')) out.push(text('safetyOtherText', 'Other safety program'))
      }
      if (key === 'athleticTeams')
        out.push(<div key="at" className={C.detail}>{text('athleticSportDescription', 'Sport')}{radio('athleticContactSport', 'Contact sport?')}
          {text('athleticSponsorshipExtent', 'Extent of sponsorship')}{select('athleticTeamAgeGroup', 'Age group', SELECT_OPTIONS.athleticTeamAgeGroup)}</div>)
      if (key === 'swimmingPool')
        out.push(<div key="pool" className={C.detail}>{select('poolConstruction', 'Pool construction', SELECT_OPTIONS.poolConstruction)}
          {checks('poolSafetyFeatures', 'Pool safety features', POOL_FEATURES)}</div>)
      if (key === 'rentOrLoanEquipment')
        out.push(<div key="re" className={C.detail}>{checks('rentEquipmentTypes', 'Type of equipment rented or loaned', RENT_EQUIPMENT_TYPES)}
          {radio('rentEquipmentInstructionGiven', 'Is instruction given to renters?')}</div>)
      if (key === 'leaseEmployees')
        out.push(<div key="le" className={C.detail}>{radio('leaseEmployeesWorkersCompCarried', 'Workers compensation carried for leased employees?')}</div>)
    }
    return <div key={`yn-${key}`} className="space-y-2">{out}</div>
  }

  // Shared payload builders: the partial send posts the SAME shape as a full submit (host rule:
  // every complete path and the partial differ only in the two _info fields and the values).
  const buildData = (): Flat => {
    const data = sanitizeYn({ ...v })
    data.name = `${data.firstName} ${data.lastName}`.trim()
    if (data.businessStartDate) data.yearBusinessStarted = data.businessStartDate.slice(0, 4)
    if (!data.desiredExpirationDate && data.desiredEffectiveDate) data.desiredExpirationDate = oneYearAfter(data.desiredEffectiveDate)
    if (data.yn_coverageTerminated === 'Yes') // reasons are tick-boxes: unticked = No (only when terminated = Yes)
      for (const r of ['nonPayment', 'nonRenewal', 'agentStopRepresenting', 'underwriting', 'conditionCorrected']) {
        const k = `general_coverageTerminated__${r}`; if (data[k] !== 'Yes') data[k] = 'No'
      }
    return data
  }
  const collectPayload = (data: Flat): Record<string, string> => {
    const payload: Record<string, string> = {}
    for (const f of fieldsFor(opts)) payload[f] = data[f] ?? ''
    for (const q of prefaceQs) payload[`_info_${q.name}`] = pf[q.name] ?? ''
    if (props.deriveLegacy) Object.assign(payload, props.deriveLegacy(data))
    for (const q of legacyQs) payload[q.name] = lg[q.name] ?? ''
    if (attribution) { payload.traffic_source = attr.current.traffic_source; payload.landing_url = attr.current.landing_url }
    Object.assign(payload, props.extraFields ?? {})
    return payload
  }
  const urlenc = (to: string, payload: Record<string, string>) => fetch(to, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ 'form-name': props.formName, ...payload }).toString(),
  })

  // "Send what I have so far": current answers, sensitive values forcibly blanked (host rule:
  // a FEIN / SSN / driver licence / date of birth / bank value is never stored in the browser
  // draft and never in a partial), the two _info fields appended. A partial keeps every answer
  // and the draft, so the visitor can finish and send again.
  const sendPartial = async () => {
    setBusy(true); setStatus('idle'); setPartialBtn('sending'); setPartialResult(null)
    try {
      const data = buildData()
      const feinTyped = (v.fein ?? '').trim() !== ''
      for (const k of sensitive) data[k] = ''
      // josh-sms mail 2026-12-23-044: a value the form preselected must not read as the
      // visitor's own answer in a partial. Full submissions are unchanged.
      if ((data.coverageTypes ?? '') !== '' && data.coverageTypes === initialCoverage.current) {
        data.coverageTypes = `${data.coverageTypes} (preselected)`
      }
      const payload = collectPayload(data)
      const labels = missingKeys.map(f => labelFor(f))
      // josh-sms mail 2026-12-23-042: a typed FEIN must not silently vanish from the story —
      // Josh has to know to ask for it again.
      if (feinTyped) labels.push('FEIN (entered, not included in a partial)')
      Object.assign(payload, statusFields('partial', labels))
      const target = props.format === 'json' ? (props.netlifyFallback ?? props.endpoint) : props.endpoint
      const res = await urlenc(target, payload)
      if (!res.ok) throw new Error(String(res.status))
      setTouched({}) // a partial must not leave required-errors on screen (044 pt 3)
      setPartialResult({ ok: true, text: PARTIAL_MESSAGE })
      setPartialBtn('sent')
    } catch {
      setPartialResult({ ok: false, text: props.errorMessage ?? 'Something went wrong. Please call us or try again.' })
      setPartialBtn('idle')
    } finally { setBusy(false) }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setPartialResult(null)
    const all = Object.fromEntries([...Object.keys(errors), ...Object.keys(pfErrors)].map(k => [k, true]))
    if (Object.keys(all).length) {
      setTouched(t => ({ ...t, ...all }))
      setStatus('bad')
      setMessage('Please complete the highlighted fields.' + (canPartial ? ' Or send what you have so far with the button below.' : ''))
      return
    }
    setBusy(true); setStatus('idle')
    try {
      const payload = collectPayload(buildData())
      Object.assign(payload, statusFields('complete', [])) // every send carries the status pair (host proof bar)
      const json = props.format === 'json'
      if (json) {
        let captured = false
        try {
          // josh-sms 140: a hung webhook must not hang the submit - abort after 15s and
          // take the fallback. The abort rejects this fetch, the catch below falls through.
          const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(15000) : undefined
          const res = await fetch(props.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal })
          if (res.ok) { const j = await res.json().catch(() => null); if (j && j.ok === true && j.stored !== false) captured = true }
        } catch { /* network failure or abort: fall through to the fallback */ }
        if (!captured) {
          if (!props.netlifyFallback) throw new Error('not stored')
          const r = await urlenc(props.netlifyFallback, payload)
          if (!r.ok) throw new Error(String(r.status))
        }
      } else {
        const res = await urlenc(props.endpoint, payload)
        if (!res.ok) throw new Error(String(res.status)) // fetch resolves on 4xx/5xx: status says whether the lead was taken
      }
      setStatus('ok'); setMessage(props.successMessage ?? 'Thank you. We received your quote request and will be in touch within 24 hours.')
      setV({ ...emptyQuote(), ...(props.defaults as Flat) }); setPf({}); setLg(legacyInit()); setTouched({})
      clearQuoteDraft() // a full submit clears the saved draft
      props.onSuccess?.()
    } catch {
      setStatus('bad'); setMessage(props.errorMessage ?? 'Something went wrong. Please call us or try again.')
    } finally { setBusy(false) }
  }

  return (
    <form name={props.formName} method="POST" data-netlify="true" data-netlify-honeypot="bot-field" noValidate onSubmit={submit} className={C.form}>
      <input type="hidden" name="form-name" value={props.formName} />
      {attribution && <><input type="hidden" name="traffic_source" value={attrVals.traffic_source} readOnly />
        <input type="hidden" name="landing_url" value={attrVals.landing_url} readOnly /></>}
      <div style={{ display: 'none' }}><input name="bot-field" tabIndex={-1} autoComplete="off" /></div>

      {resumeOpen && resume && (
        <div className={C.resumeBox} role="status" data-testid="resume-prompt">
          <p>
            <b>Continue where you left off?</b> Your answers from {new Date(resume.savedAt).toLocaleDateString()} are still on this device.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" data-testid="resume-continue" onClick={continueDraft} className={C.resumeButton}>
              Continue where I left off
            </button>
            <button type="button" data-testid="resume-start-over" onClick={startOver} className={C.resumeButton}>
              Start over
            </button>
          </div>
        </div>
      )}

      {props.preface}
      {prefaceQs.length > 0 && (
        <section className={C.section}>
          <h3 className={C.heading}>About your {props.tradeName} operation</h3>
          <div className={C.grid}>{prefaceQs.map(prefaceField)}</div>
        </section>
      )}

      <section className={C.section}>
        <h3 className={C.heading}>Your business</h3>
        <div className={C.grid}>
          {text('firstName', 'First name')}{text('lastName', 'Last name')}
          {text('businessName', 'Business name')}{text('dba', 'DBA (if any)', { required: false })}
          {select('entityType', 'Business entity', ENTITY_TYPES)}
          {text('businessStartDate', 'Date business started', { type: 'date' })}
          {opts.fein && text('fein', 'FEIN (XX-XXXXXXX)', { ph: '00-0000000', required: opts.feinRequired })}
          {text('email', 'Email', { type: 'email' })}{text('phone', 'Phone', { type: 'tel' })}
        </div>
        {/* josh-sms mail 2026-12-23-042: after a restore, say next to the field that the FEIN
            was never saved and has to be typed again. */}
        {opts.fein && feinRestoreNote && !(v.fein ?? '').trim() && (
          <p className="text-sm" data-testid="fein-restore-note">
            For your security the FEIN is not saved on this device — please type it again.
          </p>
        )}
      </section>

      {/* The plain second button, right after the contact section: a phone user sees it without
          reaching the end (josh-sms mail 2026-12-23-042 — in flow, not floating). The result
          shows directly under THIS button, success and failure (044 pt 1). */}
      {canPartial && !busy && (
        <div data-testid="partial-after-contact">
          <button type="button" data-testid="send-partial" disabled={partialBtn === 'sending'} onClick={() => { pressedPartial.current = 'top'; void sendPartial() }} className={C.partialButton}>
            {partialBtn === 'sending' ? 'Sending...' : partialBtn === 'sent' ? 'Sent' : 'Send what I have so far'}
          </button>
          {partialResult && (
            <div ref={partialResultRef} style={{ scrollMarginTop: '96px', scrollMarginBottom: '120px' }} className={partialResult.ok ? C.ok : C.bad} role={partialResult.ok ? 'status' : 'alert'} data-testid="partial-result">
              {partialResult.text}
            </div>
          )}
        </div>
      )}

      <section className={C.section}>
        <h3 className={C.heading}>Location</h3>
        <div className={C.grid}>
          {text('address', 'Mailing address')}{text('city', 'Mailing city')}
          {select('state', 'Mailing state', US_STATE_CODES)}{text('zip', 'Mailing ZIP')}
        </div>
        <button type="button" onClick={copyMailing} className="text-sm underline">Physical location is the same as mailing</button>
        <div className={C.grid}>
          {text('physicalAddress', 'Physical street address')}{text('physicalCity', 'Physical city')}
          {opts.physicalCounty && text('physicalCounty', 'Physical county')}
          {select('physicalState', 'Physical state', US_STATE_CODES)}{text('physicalZip', 'Physical ZIP')}
          {text('locationDescription', 'Description of the premises')}
          {select('premisesCityLimits', 'Inside / outside city limits', SELECT_OPTIONS.premisesCityLimits)}
          {select('premisesInterest', 'Owner / tenant of premises', SELECT_OPTIONS.premisesInterest)}
        </div>
      </section>

      <section className={C.section}>
        <h3 className={C.heading}>Operations</h3>
        {area('businessDescription', 'Description of operations')}
        <div className={C.grid}>
          {select('tradeType', 'Trade / class of business', opts.tradeTypeOptions)}
          {text('statesOfOperation', 'States where you work', { ph: 'e.g. AZ, NV' })}
          {text('lastGrossSales', 'Annual gross sales / revenue (numbers only)')}
          {text('fullTimeEmployees', 'Full-time employees')}{text('partTimeEmployees', 'Part-time employees')}
          {radio('usesSubcontractors', 'Do you use subcontractors?')}
          {text('lastSubcontractingCosts', 'Amount paid to subcontractors, last 12 months (0 if none)')}
          {text('workSubcontractedPercent', 'Percent of work subcontracted (0 if none)')}
          {v.usesSubcontractors === 'Yes' && radio('subsCarryInsurance', 'Do your subs carry their own insurance?')}
        </div>
        {v.usesSubcontractors === 'Yes' && area('workSubcontractedDescription', 'Type of work subcontracted', 136, opts.subcontractedDescriptionRequired)}
      </section>

      <section className={C.section}>
        <h3 className={C.heading}>Coverage and history</h3>
        <div className={C.grid}>
          {text('desiredEffectiveDate', 'Coverage start date', { type: 'date' })}
          {select('glEachOccurrence', 'Each occurrence limit', GL_EACH_OCCURRENCE)}
          {select('glGeneralAggregate', 'General aggregate limit', GL_GENERAL_AGGREGATE)}
          {select('glProductsCompOpsAggregate', 'Products / completed operations aggregate', GL_PRODUCTS_COMPOPS)}
          {select('glPersonalAdvertisingInjury', 'Personal & advertising injury limit', GL_PERSONAL_ADV)}
          {select('glDamageToRentedPremises', 'Damage to rented premises limit', GL_RENTED_PREMISES)}
          {select('glMedicalExpense', 'Medical expense limit', GL_MEDICAL_EXPENSE)}
          {select('glTrigger', 'Occurrence / claims-made', SELECT_OPTIONS.glTrigger)}
          {select('glAggregateAppliesTo', 'How the aggregate applies', SELECT_OPTIONS.glAggregateAppliesTo)}
          {select('billingPlan', 'Billing plan', SELECT_OPTIONS.billingPlan)}
          {radio('currentlyInsured', 'Currently insured?')}
          {v.currentlyInsured === 'Yes' && text('currentCarrier', 'Current carrier', { required: false })}
          {v.currentlyInsured === 'Yes' && text('currentPolicyExpiration', 'Current policy expiration', { type: 'date', required: false })}
          {radio('lossesLast3Years', 'Any losses in the last 3 years?')}
        </div>
        {v.lossesLast3Years === 'Yes' && (
          <div className={C.detail}>
            {text('lossCount', 'Number of losses')}{select('lossLineOfBusiness', 'Loss line of business', LOSS_LINES)}
            {text('lossDate', 'Loss date', { type: 'date' })}{text('lossDescription', 'Loss description')}
            {select('lossHistoryStatus', 'Open / closed', SELECT_OPTIONS.lossHistoryStatus)}
            {text('lossAmountPaid', 'Amount paid')}{text('lossAmountReserved', 'Amount reserved')}
            {radio('lossSubrogation', 'Subrogation?')}
          </div>
        )}
        <fieldset>
          <legend className={C.legend}>Other coverage you need (optional)</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            {OTHER_COVERAGES.map(c => {
              const picked = (v.otherCoverages ?? '').split(', ').filter(Boolean)
              return <label key={c.key} className={C.option}><input type="checkbox" checked={picked.includes(c.key)}
                onChange={() => { const n = picked.includes(c.key) ? picked.filter(x => x !== c.key) : [...picked, c.key]
                  set('otherCoverages', OTHER_COVERAGES.map(o => o.key).filter(k => n.includes(k)).join(', ')) }} />{c.label}</label>
            })}
          </div>
          {(v.otherCoverages ?? '').split(', ').filter(Boolean).map(k =>
            text(`otherCoverageDetail_${k}`, `Details for ${OTHER_COVERAGES.find(o => o.key === k)?.label ?? k}`))}
        </fieldset>
        {area('notes', 'Anything else we should know?', undefined, false)}
      </section>

      {legacyQs.length > 0 && (
        <section className={C.section}>
          <h3 className={C.heading}>More about your {props.tradeName} operation (optional)</h3>
          <div className={C.grid}>{legacyQs.map(legacyField)}</div>
        </section>
      )}

      {ynKeys.length > 0 && (
        <section className={C.section}>
          <h3 className={C.heading}>Underwriting questions</h3>
          {opts.ynRequired ? null : <p className="text-sm">Answer what you can; unanswered questions stay blank.</p>}
          {ynKeys.map(ynBlock)}
        </section>
      )}

      {status !== 'idle' && <div className={status === 'ok' ? C.ok : C.bad} role="alert">{message}</div>}

      {/* josh-sms mail 2026-12-23-038 (2): when the partial button is not showing yet but the
          visitor has answers, one line says what would unlock it — never a pale dead end. */}
      {!canPartial && hasAnyAnswer && status === 'idle' && !busy && (
        <p className="text-sm" data-testid="partial-blocked-note">
          Add your name and a phone number or email, and you can send what you have so far.
        </p>
      )}

      {/* ...and again at the bottom, in flow above the submit (josh-sms mail 2026-12-23-042). */}
      {canPartial && !busy && (
        <div data-testid="partial-bottom">
          <button type="button" data-testid="send-partial-bottom" disabled={partialBtn === 'sending'} onClick={() => { pressedPartial.current = 'bottom'; void sendPartial() }} className={C.partialButton}>
            {partialBtn === 'sending' ? 'Sending...' : partialBtn === 'sent' ? 'Sent' : 'Send what I have so far'}
          </button>
          {partialResult && (
            <div ref={partialResultBottomRef} style={{ scrollMarginTop: '96px', scrollMarginBottom: '120px' }} className={partialResult.ok ? C.ok : C.bad} role={partialResult.ok ? 'status' : 'alert'} data-testid="partial-result-bottom">
              {partialResult.text}
            </div>
          )}
        </div>
      )}

      <button type="submit" disabled={busy} className={C.button}>{busy ? 'Sending...' : 'Request my quote'}</button>
    </form>
  )
}

export default QuoteForm
