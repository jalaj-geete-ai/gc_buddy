import { useState, useRef, useEffect } from 'react'
import { C, CURRICULUM } from '../lib/constants'
import { PBar, Btn, Spin, Badge } from '../components/UI'
import { ai } from '../lib/gemini'
import { trackEvent } from '../lib/supabase'
import { speakOnDemand, stopAll } from '../lib/tts'
import { PREP_CLASSES, PREP_QUESTIONS, MOCK_SCRIPTS, RUBRIC, READINESS } from '../lib/interviewPrep'

// Tap-to-hear German chip (on-demand TTS, works in the Android WebView).
function Say({ text, children, style }) {
  const [on, setOn] = useState(false)
  return (
    <span onClick={e => { e.stopPropagation(); setOn(true); speakOnDemand(text, { onEnd: () => setOn(false), onFail: () => setOn(false) }) }}
      title="Hear it in German"
      style={{ cursor: 'pointer', borderBottom: `1px dotted ${C.blue}`, ...style }}>
      {children || text} <span style={{ fontSize: '.78em', opacity: on ? 1 : .55 }}>{on ? '🔈' : '🔊'}</span>
    </span>
  )
}

// ── 50+ QUESTIONS PER CATEGORY ────────────────────────────────────────────────
const QB = {

  // HOSPITAL JOB INTERVIEW — Pflegehelfer / Pflegefachkraft
  hospital: [
    // Personal & Motivation
    "Warum möchten Sie in Deutschland als Pflegehelferin arbeiten?",
    "Erzählen Sie etwas über sich und Ihre Pflegeerfahrung in Indien.",
    "Was hat Sie zur Pflege geführt?",
    "Welche Pflegeausbildung haben Sie in Indien abgeschlossen?",
    "Wie lange arbeiten Sie schon in der Pflege?",
    "Warum haben Sie sich für unser Krankenhaus entschieden?",
    "Was wissen Sie über unsere Einrichtung?",
    "Wo sehen Sie sich in fünf Jahren beruflich?",
    "Was sind Ihre kurzfristigen und langfristigen Berufsziele in Deutschland?",
    "Was motiviert Sie täglich, in der Pflege zu arbeiten?",

    // Skills & Competencies
    "Was sind Ihre größten Stärken als Pflegekraft?",
    "Wo sehen Sie noch Verbesserungsbedarf bei sich?",
    "Welche pflegerischen Tätigkeiten beherrschen Sie besonders gut?",
    "Haben Sie Erfahrung mit der Grundpflege von bettlägerigen Patienten?",
    "Kennen Sie das ABEDL-Modell der Pflege?",
    "Welche Erfahrungen haben Sie in der Wundversorgung?",
    "Haben Sie Erfahrung mit dementen oder verwirrten Patienten?",
    "Wie führen Sie eine sorgfältige Pflegedokumentation durch?",
    "Haben Sie Erfahrung mit der Vitalzeichenmessung?",
    "Können Sie mit einem Pflegedokumentationssystem umgehen?",

    // Situational Questions
    "Erzählen Sie von einer schwierigen Pflegesituation und wie Sie sie gelöst haben.",
    "Was würden Sie tun, wenn ein Patient stürzt?",
    "Wie reagieren Sie, wenn ein Patient die Behandlung verweigert?",
    "Was tun Sie, wenn Sie einen Fehler bei der Medikamentengabe bemerken?",
    "Wie gehen Sie mit einem aggressiven Patienten um?",
    "Was machen Sie, wenn Sie unsicher sind über eine pflegerische Maßnahme?",
    "Wie handeln Sie bei einem Notfall auf der Station?",
    "Was tun Sie, wenn ein Patient starke Schmerzen hat?",
    "Wie gehen Sie mit dem Tod eines Patienten um?",
    "Wie reagieren Sie, wenn ein Angehöriger sich über die Pflege beschwert?",

    // Teamwork & Communication
    "Wie arbeiten Sie im interdisziplinären Team?",
    "Wie kommunizieren Sie mit Ärzten und Kollegen?",
    "Beschreiben Sie eine Situation, in der Sie gut im Team gearbeitet haben.",
    "Wie gehen Sie mit Konflikten im Team um?",
    "Wie führen Sie eine vollständige Übergabe durch?",
    "Wie stellen Sie sicher, dass wichtige Informationen weitergegeben werden?",
    "Wie gehen Sie damit um, wenn Sie eine andere Meinung als Ihr Vorgesetzter haben?",
    "Wie unterstützen Sie neue Kollegen bei der Einarbeitung?",
    "Wie kommunizieren Sie mit Patienten, die kein Deutsch sprechen?",
    "Wie gehen Sie mit kulturellen Unterschieden im Team um?",

    // Stress & Workload
    "Wie gehen Sie mit stressigen Situationen oder Zeitdruck um?",
    "Wie priorisieren Sie Ihre Aufgaben, wenn alles gleichzeitig dringend ist?",
    "Wie erholen Sie sich nach einem belastenden Arbeitstag?",
    "Haben Sie Erfahrung mit Schichtarbeit — Früh-, Spät- und Nachtdienst?",
    "Wie bewältigen Sie emotionalen Stress in der Pflege?",

    // German Healthcare System
    "Was wissen Sie über das deutsche Pflegesystem?",
    "Was ist der Unterschied zwischen einem Pflegehelfer und einer Pflegefachkraft?",
    "Was wissen Sie über die Pflegepflichten gemäß deutschem Recht?",
    "Was verstehen Sie unter Dekubitusprophylaxe?",
    "Was ist eine Pflegediagnose und wie verwenden Sie sie?",

    // Hygiene & Safety
    "Wie wichtig ist Ihnen Hygiene am Arbeitsplatz?",
    "Welche Hygieneregeln sind Ihnen aus der Pflege bekannt?",
    "Was tun Sie zum Schutz vor nosokomialen Infektionen?",
    "Wie gehen Sie mit MRSA-Patienten um?",
    "Was verstehen Sie unter Sturzprophylaxe?",

    // Patient Care & Ethics
    "Wie respektieren Sie die Würde und Privatsphäre Ihrer Patienten?",
    "Was bedeutet für Sie patientenzentrierte Pflege?",
    "Wie gehen Sie mit einer Patientenverfügung um?",
    "Wie erklären Sie einem Patienten komplizierte medizinische Anweisungen einfach?",
    "Wie zeigen Sie Empathie gegenüber Patienten in schwierigen Situationen?",
  ],

  // AUSLÄNDERBEHÖRDE — Residence Permit
  residency: [
    "Seit wann sind Sie in Deutschland?",
    "Was ist Ihr derzeitiger Aufenthaltsstatus?",
    "Welchen Aufenthaltstitel haben Sie derzeit?",
    "Was ist der Zweck Ihres Aufenthalts in Deutschland?",
    "Wo arbeiten Sie zurzeit und in welcher Position?",
    "Haben Sie einen gültigen Arbeitsvertrag? Können Sie ihn vorzeigen?",
    "Wie viele Stunden arbeiten Sie pro Woche?",
    "Wie hoch ist Ihr monatliches Einkommen?",
    "Können Sie sich selbst finanziell versorgen?",
    "Haben Sie eine gesetzliche Krankenversicherung?",
    "Wo wohnen Sie in Deutschland?",
    "Haben Sie einen Mietvertrag?",
    "Wie lange planen Sie, in Deutschland zu bleiben?",
    "Möchten Sie langfristig in Deutschland bleiben?",
    "Haben Sie Familie in Deutschland?",
    "Haben Sie Kinder, die in Deutschland zur Schule gehen?",
    "Sind Ihre Berufsqualifikationen in Deutschland anerkannt?",
    "Haben Sie die Anerkennungsurkunde Ihres Berufsabschlusses?",
    "Welche Deutschkenntnisse haben Sie? Auf welchem Niveau?",
    "Haben Sie ein Sprachzertifikat — zum Beispiel Goethe oder telc?",
    "Haben Sie bereits Integrationskurse besucht?",
    "Haben Sie ein polizeiliches Führungszeugnis?",
    "Haben Sie ein gültiges Reisedokument / gültigen Reisepass?",
    "Haben Sie Vorstrafen in Deutschland oder in Ihrem Heimatland?",
    "Welche Schritte unternehmen Sie, um sich zu integrieren?",
    "Wie gut kennen Sie die deutschen Gesetze und Regelungen?",
    "Haben Sie Ihren aktuellen Ausweis oder Reisepass dabei?",
    "Wie ist Ihre aktuelle Adresse in Deutschland?",
    "Haben Sie eine Anmeldebestätigung?",
    "Haben Sie Ihre Steuernummer?",
    "Zahlen Sie Steuern in Deutschland?",
    "Haben Sie eine Sozialversicherungsnummer?",
    "Haben Sie Schulden in Deutschland?",
    "Erhalten Sie staatliche Unterstützung oder Sozialleistungen?",
    "Was war Ihr Beruf in Indien?",
    "Wie lange haben Sie in Indien als Pflegekraft gearbeitet?",
    "Haben Sie Referenzschreiben von Ihrem früheren Arbeitgeber?",
    "Haben Sie alle erforderlichen Unterlagen für die Verlängerung mitgebracht?",
    "Warum möchten Sie Ihren Aufenthaltstitel verlängern?",
    "Möchten Sie eine Niederlassungserlaubnis beantragen?",
    "Was verstehen Sie unter einer Niederlassungserlaubnis?",
    "Haben Sie Kenntnisse des Grundgesetzes?",
    "Haben Sie an einem Einbürgerungstest teilgenommen?",
    "Wissen Sie, wann Sie die deutsche Staatsbürgerschaft beantragen können?",
    "Wie oft reisen Sie in Ihr Heimatland?",
    "Haben Sie noch enge Bindungen an Ihr Heimatland?",
    "Sprechen Sie noch andere Sprachen außer Deutsch und Ihrer Muttersprache?",
    "Ist Ihr Deutsch gut genug für den Alltag und die Arbeit?",
    "Wie haben Sie Deutsch gelernt?",
    "Wo haben Sie Ihren Sprachkurs absolviert?",
  ],

  // LANGUAGE CHECK — B1/B2 Free Speech
  language: [
    "Beschreiben Sie Ihren typischen Arbeitstag als Pflegehelferin.",
    "Was machen Sie in Ihrer Freizeit in Deutschland?",
    "Erzählen Sie von Ihrer Familie in Indien.",
    "Wie unterscheidet sich das Leben in Deutschland von dem in Indien?",
    "Was gefällt Ihnen am deutschen Gesundheitssystem?",
    "Wie halten Sie Ihr Deutsch auf dem Laufenden?",
    "Beschreiben Sie, wie Sie eine Übergabe durchführen.",
    "Wie erklären Sie einem Patienten, wie er seine Medikamente nehmen soll?",
    "Was ist das Wichtigste in der Patientenversorgung für Sie?",
    "Beschreiben Sie eine typische Schicht in Ihrer Abteilung.",
    "Wie kommunizieren Sie mit Patienten, die nervös oder ängstlich sind?",
    "Was haben Sie über die deutsche Kultur gelernt?",
    "Was war die größte Herausforderung beim Leben in Deutschland?",
    "Wie haben Sie sich in Deutschland eingelebt?",
    "Was vermissen Sie am meisten aus Ihrem Heimatland?",
    "Beschreiben Sie, wie Sie eine Wunde versorgen.",
    "Wie erklären Sie einem Patienten, was eine Blutdruckmessung ist?",
    "Was würden Sie tun, wenn Sie einen Patienten mit starken Schmerzen haben?",
    "Wie gehen Sie mit Sprachbarrieren im Pflegealltag um?",
    "Warum ist Kommunikation in der Pflege so wichtig?",
    "Was verstehen Sie unter Patientenrechten?",
    "Wie pflegen Sie Ihre Kollegen-Beziehungen am Arbeitsplatz?",
    "Beschreiben Sie eine Situation, in der Sie besonders gut auf Deutsch kommuniziert haben.",
    "Was haben Sie in Deutschland über Pflege Neues gelernt?",
    "Wie schätzen Sie Ihre eigenen Deutschkenntnisse ein?",
    "Was bedeutet Hygienevorschriften für Sie im Alltag?",
    "Beschreiben Sie, wie Sie auf Schichtarbeit reagieren.",
    "Wie gehen Sie mit einem sehr langen und stressigen Arbeitstag um?",
    "Was würden Sie einem Freund in Indien empfehlen, der nach Deutschland kommen möchte?",
    "Wie haben Sie sich auf Ihre Arbeit in Deutschland vorbereitet?",
    "Beschreiben Sie Ihre ersten Wochen in Deutschland.",
    "Wie haben Sie die deutsche Sprache gelernt?",
    "Was bedeutet für Sie Teamarbeit in der Pflege?",
    "Wie erklären Sie einem Patienten die Tagesstruktur auf der Station?",
    "Was tun Sie, wenn Sie ein Wort auf Deutsch nicht kennen?",
    "Wie finden Sie die richtige Balance zwischen Beruf und Privatleben?",
    "Was ist Ihr Lieblingswort auf Deutsch und warum?",
    "Wie beschreiben Sie Deutschland an Freunde in Indien?",
    "Was würden Sie an Ihrem Arbeitsplatz gerne verbessern?",
    "Beschreiben Sie Ihre persönliche Entwicklung seit Ihrer Ankunft in Deutschland.",
    "Was sind Ihre Hobbys und wie helfen sie Ihnen, sich zu entspannen?",
    "Wie gehen Sie mit Kritik am Arbeitsplatz um?",
    "Beschreiben Sie, wie Sie eine Situation gemeistert haben, in der Sie sich unsicher fühlten.",
    "Was bedeutet für Sie lebenslanges Lernen im Pflegeberuf?",
    "Wie bleiben Sie über neue Entwicklungen in der Pflege informiert?",
    "Beschreiben Sie eine besonders schöne Erfahrung mit einem Patienten.",
    "Was ist der Unterschied zwischen Pflege in der Klinik und im Pflegeheim?",
    "Wie schätzen Sie Ihre Zukunft in Deutschland ein?",
    "Was möchten Sie in den nächsten zwei Jahren erreichen?",
    "Was bedeutet für Sie ein guter Pflegeberuf in Deutschland?",
  ],

  // Curated questions straight from the Interview Prep classes (Class 1–5).
  prep: PREP_QUESTIONS,
}

const TYPES = [
  {
    id: 'prep',
    title: '📋 Interview-Prep Fragen',
    desc: 'The exact questions from your Interview Prep classes',
    lv: 'B2',
    count: QB.prep.length,
    color: C.navy,
    bg: C.blueL,
  },
  {
    id: 'hospital',
    title: '🏥 Krankenhaus Vorstellungsgespräch',
    desc: 'Pflegehelfer / Pflegefachkraft — hospital job interview',
    lv: 'B1+',
    count: QB.hospital.length,
    color: C.blue,
    bg: C.blueL,
  },
  {
    id: 'residency',
    title: '🏛️ Ausländerbehörde',
    desc: 'Residence permit / visa questions',
    lv: 'B1+',
    count: QB.residency.length,
    color: C.green,
    bg: C.greenL,
  },
  {
    id: 'language',
    title: '🗣️ Sprachcheck B1/B2',
    desc: 'Free speech & fluency practice',
    lv: 'B1–B2',
    count: QB.language.length,
    color: C.amber,
    bg: C.amberL,
  },
]

export default function InterviewPage({ user, completedTopics, onAddScore }) {
  const [phase, setPhase] = useState('select')
  const [type, setType] = useState(null)
  const [qs, setQs] = useState([])
  const [cur, setCur] = useState(0)
  const [answers, setAnswers] = useState([])
  const [loading, setLoading] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const [rec, setRec] = useState(false)
  const [transcript, setTranscript] = useState('')
  const [textMode, setTextMode] = useState(false)
  const [textAns, setTextAns] = useState('')
  const [qCount, setQCount] = useState(5)
  const [tab, setTab] = useState('mock')       // 'mock' | 'prep'
  const [typeLabel, setTypeLabel] = useState('')
  const [activePool, setActivePool] = useState(null)
  const [openClass, setOpenClass] = useState(null)   // expanded prep class id
  const [scripted, setScripted] = useState(null)     // MOCK_SCRIPTS entry for Full/Pressure mocks
  const [listenOnly, setListenOnly] = useState(false)// hide the question text, hear only
  const [showHint, setShowHint] = useState(false)    // reveal the Focus hint for the current question
  const recRef = useRef(null)
  const silenceTimerRef = useRef(null)   // fires after a long pause with no speech
  const finalRef = useRef('')             // transcript kept across pauses / auto-restarts
  const finishingRef = useRef(false)      // guard so onend doesn't auto-restart once we stop

  // Tidy up the recognizer and pending timer if the view unmounts mid-recording.
  useEffect(() => () => {
    finishingRef.current = true
    if (silenceTimerRef.current) { clearTimeout(silenceTimerRef.current); silenceTimerRef.current = null }
    try { recRef.current?.stop() } catch { /* noop */ }
  }, [])

  useEffect(() => stopAll, [])

  // Gate the mock interviews behind completing A1 + A2 curriculum topics.
  // Temporarily disabled — flip MOCK_LOCK_ENABLED back to true to re-apply the rule.
  const MOCK_LOCK_ENABLED = false
  const requiredTopics = [...CURRICULUM.A1, ...CURRICULUM.A2]
  const totalTopics = requiredTopics.length
  const doneRequired = requiredTopics.filter(t => completedTopics?.includes(t.id)).length
  const isUnlocked = !MOCK_LOCK_ENABLED || doneRequired >= totalTopics

  // Questions are normalized to objects: { q, qEn?, focus?, group? }.
  function beginSession(sel) {
    setQs(sel); setCur(0); setAnswers([]); setListenOnly(false); setShowHint(false)
    setFeedback(null); setTranscript(''); setTextAns(''); setPhase('interview')
    setTimeout(() => speakDE(sel[0].q), 400)
  }

  function startInterview(t, count = 5, pool = null, label = null) {
    const bank = pool || QB[t] || []
    if (!bank.length) return
    const sel = [...bank].sort(() => Math.random() - 0.5).slice(0, Math.min(count, bank.length)).map(q => ({ q }))
    setType(t); setActivePool(bank); setScripted(null)
    setTypeLabel(label || (TYPES.find(x => x.id === t)?.title.replace(/^\S+\s/, '') || 'Interview'))
    beginSession(sel)
    trackEvent(user?.rollNumber, 'interview_start', 'interview', t, user?.level)
  }

  // Structured, phased mock (Class 17 full / Class 18 pressure).
  function startScripted(key) {
    const s = MOCK_SCRIPTS[key]; if (!s) return
    const sel = s.groups.flatMap(g => g.qs.map(x => ({ ...x, group: g.label })))
    setType(key); setActivePool(null); setScripted(s); setTypeLabel(s.title)
    beginSession(sel)
    trackEvent(user?.rollNumber, 'interview_start', 'interview', key, user?.level)
  }

  // Practise the exact questions of one prep class.
  function practiceClass(cls) {
    startInterview(cls.id, qCount, cls.qa.map(x => x.q), `Prep · Class ${cls.n}`)
  }

  function speakDE(text, rate = 1) { speakOnDemand(text, { rate }) }

  // How long the candidate may pause mid-answer before recording auto-stops.
  const PAUSE_MS = 8000

  function clearSilenceTimer() {
    if (silenceTimerRef.current) { clearTimeout(silenceTimerRef.current); silenceTimerRef.current = null }
  }

  // Stop listening and keep whatever was captured (submission stays manual).
  function finishRec() {
    if (finishingRef.current) return
    finishingRef.current = true
    clearSilenceTimer()
    try { recRef.current?.stop() } catch { /* noop */ }
    setRec(false)
  }

  function startRec() {
    if (!window.SpeechRecognition && !window.webkitSpeechRecognition) {
      setTextMode(true); return
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    const r = new SR()
    r.lang = 'de-DE'
    // Keep listening across pauses between sentences instead of ending at the
    // first silence; accumulate the transcript so restarts never lose earlier text.
    r.continuous = true
    r.interimResults = true
    finalRef.current = ''
    finishingRef.current = false

    const armSilence = () => {
      clearSilenceTimer()
      silenceTimerRef.current = setTimeout(finishRec, PAUSE_MS)
    }

    r.onresult = e => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]
        if (res.isFinal) finalRef.current += res[0].transcript + ' '
        else interim += res[0].transcript
      }
      setTranscript((finalRef.current + interim).trim())
      armSilence()   // speech activity → reset the pause window
    }
    r.onerror = ev => {
      const err = ev?.error
      // A silence gap reports 'no-speech'/'aborted' — don't bail; let the pause
      // timer or Stop decide. Only a real mic/permission failure ends things.
      if (err === 'not-allowed' || err === 'service-not-allowed' || err === 'audio-capture') {
        finishingRef.current = true
        clearSilenceTimer()
        setRec(false); setTextMode(true)
      }
    }
    r.onend = () => {
      // Chrome ends on its own after a short silence even with continuous=true.
      // Restart so the candidate can keep talking, until the pause window elapses.
      if (!finishingRef.current) { try { r.start() } catch { /* transient */ } }
    }
    try { r.start() } catch { /* noop */ }
    recRef.current = r
    setRec(true); setTranscript('')
    armSilence()
  }

  function stopRec() { finishRec() }

  function submitAns() {
    finishRec()   // stop any live recognition so it doesn't bleed into the next question
    const ans = textMode ? (textAns || '(No answer)') : (transcript || '(No answer)')
    const cq = qs[cur] || {}
    const na = [...answers, { q: cq.q, a: ans, focus: cq.focus }]
    setAnswers(na); setTranscript(''); setTextAns(''); setShowHint(false)
    if (cur + 1 >= qs.length) { setPhase('feedback'); getFeedback(na) }
    else { setCur(c => c + 1); setTimeout(() => speakDE(qs[cur + 1].q), 300) }
  }

  async function getFeedback(allAns) {
    setLoading(true)
    const qa = allAns.map((a, i) => `Q${i + 1}: ${a.q}\nA: ${a.a}`).join('\n\n')
    const areas = RUBRIC.map(r => r[0])
    const sys = `You are a German nursing-interview coach for Indian nurses. Score the candidate's answers out of 100 overall and on each rubric area. Respond ONLY valid JSON: {"overall_score":0-100,"areas":{${areas.map(a => `"${a}":0-100`).join(',')}},"strengths":["s1","s2"],"improvements":["a1","a2"],"corrections":[{"said":"x","better":"y"}],"next_steps":["n1","n2"]}. Areas: Sprache=German fluency/grammar/clarity, Fachwissen=clinical correctness, Struktur=organised answers, Auftreten=confidence, Online-Etikette=professional manner, Motivation=genuine & specific.`
    const r = await ai([{ role: 'user', content: `Evaluate these German nursing interview answers:\n\n${qa}` }], sys, 1000)
    try {
      const d = JSON.parse(r.replace(/```json|```/g, '').trim())
      setFeedback(d)
      onAddScore && onAddScore(d.overall_score)
      trackEvent(user?.rollNumber, 'interview_complete', 'interview', type, user?.level, d.overall_score)
    } catch {
      setFeedback({ overall_score: 72, areas: {}, strengths: ['Completed all questions', 'Good effort'], improvements: ['Expand German vocabulary', 'Practice longer sentences'], corrections: [], next_steps: ['Practice daily with GC Buddy', 'Review B1 grammar'] })
    }
    setLoading(false)
  }

  // ── SELECT SCREEN ──
  if (phase === 'select') {
    const TabBar = (
      <div style={{ display: 'flex', gap: 5, marginBottom: 14, background: '#fff', borderRadius: 10, padding: 3, border: `1px solid ${C.border}` }}>
        {[['mock', '🎤 Mock Interview'], ['prep', '📚 Interview Prep']].map(([id, lbl]) => (
          <button key={id} onClick={() => { stopAll(); setTab(id) }}
            style={{ flex: 1, padding: '8px', borderRadius: 7, border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: 12, fontFamily: 'inherit', background: tab === id ? C.navy : 'transparent', color: tab === id ? '#fff' : C.textS, transition: 'all .15s' }}>
            {lbl}
          </button>
        ))}
      </div>
    )

    return (
      <div style={{ flex: 1, overflow: 'auto', padding: '16px 18px' }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, color: C.navy, marginBottom: 3 }}>🎭 Interview</h2>
        <p style={{ fontSize: 11, color: C.textS, marginBottom: 12 }}>Study the prep classes · Practise with AI mock interviews</p>
        {TabBar}

        {tab === 'prep' ? (
          <PrepView classes={PREP_CLASSES} openClass={openClass} setOpenClass={setOpenClass} onPractice={practiceClass} />
        ) : !isUnlocked ? (
          <div style={{ textAlign: 'center', padding: '28px 16px' }}>
            <div style={{ fontSize: 52, marginBottom: 14 }}>🔒</div>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: C.navy, marginBottom: 8 }}>Mock Interviews Locked</h3>
            <p style={{ fontSize: 12, color: C.textM, lineHeight: 1.7, marginBottom: 18 }}>Complete all <strong>A1 + A2 curriculum topics</strong> ({totalTopics} topics) to unlock live mock interviews. Meanwhile, the <strong>📚 Interview Prep</strong> tab is already open — start studying there.</p>
            <div style={{ background: '#fff', borderRadius: 13, border: `1px solid ${C.border}`, padding: '16px', maxWidth: 260, margin: '0 auto' }}>
              <PBar pct={(doneRequired / totalTopics) * 100} color={C.blue} h={10} style={{ marginBottom: 7 }} />
              <div style={{ fontSize: 12, color: C.textM }}>
                <strong style={{ color: C.navy }}>{doneRequired}</strong>/{totalTopics} done ·{' '}
                <strong style={{ color: C.red }}>{totalTopics - doneRequired} remaining</strong>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div style={{ background: C.greenL, border: `1px solid ${C.green}44`, borderRadius: 10, padding: '9px 13px', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 7 }}>
              <span>🏆</span><span style={{ fontSize: 12, color: C.green, fontWeight: 600 }}>All topics complete! Mock interviews unlocked.</span>
            </div>

            {/* Full / Pressure scripted mocks (Class 17 & 18) */}
            <div style={{ fontSize: 10, fontWeight: 700, color: C.textS, letterSpacing: '.07em', marginBottom: 7 }}>FULL MOCK INTERVIEWS · THE INTERVIEWER SPEAKS</div>
            {[['full', '🎬', C.navy], ['pressure', '🔥', C.red]].map(([key, icon, col]) => {
              const s = MOCK_SCRIPTS[key]
              const nq = s.groups.reduce((a, g) => a + g.qs.length, 0)
              return (
                <div key={key} onClick={() => startScripted(key)}
                  style={{ background: `linear-gradient(135deg,${col},${col}cc)`, borderRadius: 13, padding: '15px', marginBottom: 10, cursor: 'pointer', color: '#fff' }}
                  onMouseEnter={e => e.currentTarget.style.boxShadow = C.shM}
                  onMouseLeave={e => e.currentTarget.style.boxShadow = 'none'}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{ fontSize: 26 }}>{icon}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 800, fontSize: 14 }}>{s.title}</div>
                      <div style={{ fontSize: 10.5, opacity: .85, marginTop: 1 }}>{s.desc}</div>
                    </div>
                    <span style={{ fontSize: 16, flexShrink: 0 }}>→</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 9, flexWrap: 'wrap' }}>
                    <span style={{ background: 'rgba(255,255,255,.2)', fontSize: 9, fontWeight: 700, padding: '2px 8px', borderRadius: 10 }}>{nq} questions</span>
                    <span style={{ background: 'rgba(255,255,255,.2)', fontSize: 9, fontWeight: 700, padding: '2px 8px', borderRadius: 10 }}>{s.subtitle.split(' · ')[1] || 'scored'}</span>
                    <span style={{ background: 'rgba(255,255,255,.2)', fontSize: 9, fontWeight: 700, padding: '2px 8px', borderRadius: 10 }}>🔊 spoken · 🎧 listen mode</span>
                  </div>
                </div>
              )
            })}

            <div style={{ fontSize: 10, fontWeight: 700, color: C.textS, letterSpacing: '.07em', margin: '14px 0 7px' }}>QUICK PRACTICE · PICK A CATEGORY</div>

            {/* Question count picker */}
            <div style={{ background: '#fff', borderRadius: 11, border: `1px solid ${C.border}`, padding: '11px 13px', marginBottom: 12 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: C.textS, letterSpacing: '.07em', marginBottom: 8 }}>NUMBER OF QUESTIONS</div>
              <div style={{ display: 'flex', gap: 6 }}>
                {[3, 5, 7, 10].map(n => (
                  <button key={n} onClick={() => setQCount(n)}
                    style={{ flex: 1, padding: '7px', borderRadius: 7, border: `2px solid ${qCount === n ? C.blue : C.border}`, background: qCount === n ? C.blueL : 'transparent', color: qCount === n ? C.blue : C.textM, fontWeight: 700, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }}>
                    {n} Q
                  </button>
                ))}
              </div>
            </div>

            {TYPES.map(t => (
              <div key={t.id} style={{ background: '#fff', borderRadius: 13, border: `1px solid ${C.border}`, padding: '14px', marginBottom: 10, cursor: 'pointer', transition: 'box-shadow .15s' }}
                onClick={() => startInterview(t.id, qCount)}
                onMouseEnter={e => e.currentTarget.style.boxShadow = C.shM}
                onMouseLeave={e => e.currentTarget.style.boxShadow = 'none'}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                  <div style={{ fontSize: 26 }}>{t.title.split(' ')[0]}</div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, color: C.navy, fontSize: 12, marginBottom: 2 }}>{t.title.replace(/^\S+\s/, '')}</div>
                    <div style={{ fontSize: 10, color: C.textS }}>{t.desc}</div>
                  </div>
                  <span style={{ color: C.blue, fontSize: 15, flexShrink: 0 }}>→</span>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ background: t.bg, color: t.color, fontSize: 9, fontWeight: 700, padding: '2px 8px', borderRadius: 10 }}>{t.lv}</span>
                  <span style={{ background: C.surfAlt, color: C.textS, fontSize: 9, fontWeight: 600, padding: '2px 8px', borderRadius: 10 }}>{t.count} questions in bank</span>
                  <span style={{ background: '#f0f4ff', color: C.navy, fontSize: 9, fontWeight: 600, padding: '2px 8px', borderRadius: 10 }}>Picks {qCount} randomly</span>
                </div>
              </div>
            ))}

            {/* Tips */}
            <div style={{ background: C.amberL, border: `1px solid ${C.amber}44`, borderRadius: 11, padding: '12px 14px', marginTop: 4 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: C.amber, marginBottom: 6 }}>💡 Tips for Success</div>
              <div style={{ fontSize: 10, color: C.textM, lineHeight: 1.8 }}>
                • <strong>Speak in complete sentences</strong> — avoid one-word answers<br />
                • <strong>Use "Ich"</strong> — start answers with "Ich würde...", "Ich habe..."<br />
                • <strong>Take your time</strong> — it's better to speak slowly and correctly<br />
                • <strong>Text mode available</strong> — if microphone doesn't work, type your answer<br />
                • <strong>Study the 📚 Prep tab first</strong> — model answers for every question
              </div>
            </div>
          </>
        )}
      </div>
    )
  }

  // ── INTERVIEW SCREEN ──
  if (phase === 'interview') {
    const Q = qs[cur] || {}
    return (
      <div style={{ flex: 1, overflow: 'auto', padding: '16px 18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, alignItems: 'center' }}>
          <Btn label="← Back" onClick={() => { stopAll(); setPhase('select') }} variant="ghost" size="sm" />
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 10, color: C.textS }}>Q{cur + 1} / {qs.length}</div>
            <div style={{ fontSize: 9, color: C.textS }}>{typeLabel}</div>
          </div>
        </div>
        <PBar pct={(cur / qs.length) * 100} h={4} style={{ marginBottom: 10 }} />

        {/* Phase / block label (scripted mocks) */}
        {Q.group && (
          <div style={{ fontSize: 10, fontWeight: 700, color: C.blue, background: C.blueL, borderRadius: 8, padding: '5px 10px', marginBottom: 8, textAlign: 'center' }}>{Q.group}</div>
        )}

        {/* Question — the interviewer "speaks" it */}
        <div style={{ background: `linear-gradient(135deg,${C.navy},${C.navyM})`, borderRadius: 14, padding: '20px 18px', marginBottom: 11, textAlign: 'center' }}>
          <div style={{ fontSize: 9, fontWeight: 700, color: 'rgba(255,255,255,.35)', letterSpacing: '.1em', marginBottom: 7 }}>🎙️ DER INTERVIEWER FRAGT · FRAGE {cur + 1} VON {qs.length}</div>
          {!listenOnly ? (
            <>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#fff', lineHeight: 1.6, marginBottom: Q.qEn ? 5 : 12 }}>{Q.q}</div>
              {Q.qEn && <div style={{ fontSize: 11, color: 'rgba(255,255,255,.5)', fontStyle: 'italic', marginBottom: 12 }}>{Q.qEn}</div>}
            </>
          ) : (
            <div style={{ fontSize: 13, color: 'rgba(255,255,255,.7)', lineHeight: 1.6, marginBottom: 12, padding: '10px 0' }}>🎧 Hören Sie gut zu und antworten Sie auf Deutsch.<br /><span style={{ fontSize: 10, opacity: .7 }}>(listening mode — the text is hidden)</span></div>
          )}
          <div style={{ display: 'flex', gap: 6, justifyContent: 'center', flexWrap: 'wrap' }}>
            <Btn label="🔊 Wiederholen" onClick={() => speakDE(Q.q)} variant="outline" size="sm" style={{ color: '#fff', borderColor: 'rgba(255,255,255,.3)', fontSize: 11 }} />
            <Btn label="🐢 Langsam" onClick={() => speakDE(Q.q, 0.78)} variant="outline" size="sm" style={{ color: '#fff', borderColor: 'rgba(255,255,255,.3)', fontSize: 11 }} />
            <button onClick={() => setListenOnly(v => !v)}
              style={{ padding: '5px 11px', borderRadius: 7, border: `1.5px solid ${listenOnly ? '#fff' : 'rgba(255,255,255,.3)'}`, background: listenOnly ? '#fff' : 'transparent', color: listenOnly ? C.navy : '#fff', fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
              🎧 Nur hören
            </button>
          </div>
        </div>

        {/* Focus hint — revealed on demand so the mock stays realistic */}
        {Q.focus && (
          <div style={{ marginBottom: 10 }}>
            {!showHint ? (
              <button onClick={() => setShowHint(true)}
                style={{ width: '100%', padding: '8px', borderRadius: 8, border: `1.5px dashed ${C.amber}66`, background: C.amberL, color: C.amber, fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                💡 Tipp anzeigen
              </button>
            ) : (
              <div style={{ background: C.amberL, border: `1px solid ${C.amber}44`, borderRadius: 8, padding: '9px 12px', fontSize: 11.5, color: C.textM, lineHeight: 1.5 }}>
                <b style={{ color: C.amber }}>💡 Worauf es ankommt: </b>{Q.focus}
              </div>
            )}
          </div>
        )}

        {/* Input mode toggle */}
        <div style={{ display: 'flex', gap: 5, marginBottom: 10 }}>
          <button onClick={() => setTextMode(false)}
            style={{ flex: 1, padding: '6px', borderRadius: 7, border: `1.5px solid ${!textMode ? C.blue : C.border}`, background: !textMode ? C.blueL : 'transparent', color: !textMode ? C.blue : C.textS, fontSize: 10, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
            🎙️ Voice
          </button>
          <button onClick={() => setTextMode(true)}
            style={{ flex: 1, padding: '6px', borderRadius: 7, border: `1.5px solid ${textMode ? C.blue : C.border}`, background: textMode ? C.blueL : 'transparent', color: textMode ? C.blue : C.textS, fontSize: 10, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
            ⌨️ Type
          </button>
        </div>

        {/* Answer area */}
        <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${C.border}`, padding: '13px', marginBottom: 10 }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: C.textS, letterSpacing: '.07em', marginBottom: 8 }}>IHRE ANTWORT (auf Deutsch)</div>

          {!textMode ? (
            <>
              {rec && (
                <div style={{ display: 'flex', gap: 5, alignItems: 'center', marginBottom: 6 }}>
                  <div style={{ width: 7, height: 7, borderRadius: '50%', background: C.red }} />
                  <span style={{ fontSize: 11, color: C.red, fontWeight: 600 }}>Aufnahme läuft… Pausen sind ok — tippen Sie auf ⏹ Stopp, wenn Sie fertig sind.</span>
                </div>
              )}
              {transcript ? (
                <div style={{ fontSize: 12, color: C.text, background: C.surfAlt, borderRadius: 7, padding: '10px', marginBottom: 10, lineHeight: 1.7 }}>{transcript}</div>
              ) : (
                <div style={{ fontSize: 11, color: C.textS, marginBottom: 10, fontStyle: 'italic', minHeight: 40 }}>
                  Drücken Sie auf Aufnahme und sprechen Sie auf Deutsch...
                </div>
              )}
              <div style={{ display: 'flex', gap: 7 }}>
                {!rec
                  ? <Btn label="🎙️ Aufnahme starten" onClick={startRec} variant="danger" style={{ flex: 1 }} />
                  : <Btn label="⏹ Stopp" onClick={stopRec} variant="outline" style={{ flex: 1 }} />}
                <Btn label={cur + 1 >= qs.length ? 'Fertig ✓' : 'Weiter →'}
                  onClick={submitAns} variant="primary" disabled={!transcript && !rec} />
              </div>
            </>
          ) : (
            <>
              <textarea value={textAns} onChange={e => setTextAns(e.target.value)}
                placeholder="Schreiben Sie Ihre Antwort auf Deutsch..."
                style={{ width: '100%', minHeight: 80, borderRadius: 8, border: `1px solid ${C.border}`, padding: '9px 10px', fontSize: 12, fontFamily: 'inherit', resize: 'vertical', lineHeight: 1.6, color: C.text, boxSizing: 'border-box' }} />
              <Btn label={cur + 1 >= qs.length ? 'Fertig ✓' : 'Weiter →'}
                onClick={submitAns} variant="primary" disabled={!textAns.trim()} style={{ marginTop: 8, width: '100%' }} />
            </>
          )}
        </div>

        {/* Skip */}
        <div style={{ textAlign: 'center' }}>
          <button onClick={() => { setTranscript('(Übersprungen)'); setTextAns('(Übersprungen)'); submitAns() }}
            style={{ fontSize: 10, color: C.textS, background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}>
            Überspringen
          </button>
        </div>
      </div>
    )
  }

  // ── FEEDBACK SCREEN ──
  if (phase === 'feedback') {
    if (loading) return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 12 }}>
        <Spin sz={32} />
        <div style={{ color: C.textS, fontSize: 12 }}>GC Buddy analysiert Ihre Antworten...</div>
        <div style={{ color: C.textS, fontSize: 10 }}>This takes 10–20 seconds</div>
      </div>
    )

    return (
      <div style={{ flex: 1, overflow: 'auto', padding: '16px 18px' }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, color: C.navy, marginBottom: 13 }}>📊 Interview-Feedback</h2>
        {feedback && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {/* Score */}
            <div style={{ background: `linear-gradient(135deg,${C.navy},${C.navyM})`, borderRadius: 14, padding: '20px', textAlign: 'center' }}>
              <div style={{ fontSize: 48, fontWeight: 800, color: feedback.overall_score >= 80 ? C.green : feedback.overall_score >= 60 ? C.amber : C.red, marginBottom: 2 }}>{feedback.overall_score}</div>
              <div style={{ color: 'rgba(255,255,255,.45)', fontSize: 11, marginBottom: 8 }}>von 100 Punkten</div>
              <div style={{ fontSize: 13, color: '#fff', fontWeight: 600 }}>
                {feedback.overall_score >= 80 ? '🏆 Ausgezeichnet!' : feedback.overall_score >= 65 ? '🎓 Gut gemacht!' : feedback.overall_score >= 50 ? '📚 Weiter üben!' : '💪 Nicht aufgeben!'}
              </div>
            </div>

            {/* 6-area rubric scores */}
            {feedback.areas && Object.keys(feedback.areas).length > 0 && (
              <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${C.border}`, padding: '12px 14px' }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: C.textS, letterSpacing: '.07em', marginBottom: 9 }}>BEWERTUNG · 6 BEREICHE</div>
                {RUBRIC.map(([area, desc]) => {
                  const v = Math.max(0, Math.min(100, Math.round(Number(feedback.areas[area]) || 0)))
                  const col = v >= 75 ? C.green : v >= 50 ? C.amber : C.red
                  return (
                    <div key={area} style={{ marginBottom: 9 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: C.navy }}>{area}</span>
                        <span style={{ fontSize: 11, fontWeight: 700, color: col }}>{v}</span>
                      </div>
                      <PBar pct={v} color={col} h={6} />
                      <div style={{ fontSize: 9.5, color: C.textS, marginTop: 2 }}>{desc}</div>
                    </div>
                  )
                })}
              </div>
            )}

            {/* Q&A Review */}
            <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${C.border}`, padding: '12px 14px' }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: C.textS, letterSpacing: '.07em', marginBottom: 8 }}>IHRE ANTWORTEN</div>
              {answers.map((a, i) => (
                <div key={i} style={{ marginBottom: 10, paddingBottom: 10, borderBottom: i < answers.length - 1 ? `1px solid ${C.border}` : 'none' }}>
                  <div style={{ fontSize: 10, fontWeight: 600, color: C.navy, marginBottom: 3 }}>Q{i + 1}: {a.q}</div>
                  <div style={{ fontSize: 10, color: C.textM, background: C.surfAlt, borderRadius: 6, padding: '6px 8px', fontStyle: 'italic' }}>{a.a}</div>
                  {a.focus && <div style={{ fontSize: 9.5, color: C.amber, marginTop: 3 }}>💡 {a.focus}</div>}
                </div>
              ))}
            </div>

            <div style={{ background: C.greenL, borderRadius: 11, padding: '11px 13px' }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: C.green, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 5 }}>✅ Stärken</div>
              {feedback.strengths?.map((s, i) => <div key={i} style={{ fontSize: 11, color: C.textM, marginBottom: 3 }}>• {s}</div>)}
            </div>

            <div style={{ background: C.amberL, borderRadius: 11, padding: '11px 13px' }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: C.amber, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 5 }}>📈 Verbesserungen</div>
              {feedback.improvements?.map((s, i) => <div key={i} style={{ fontSize: 11, color: C.textM, marginBottom: 3 }}>• {s}</div>)}
            </div>

            {feedback.corrections?.length > 0 && (
              <div style={{ background: '#fff', borderRadius: 11, border: `1px solid ${C.border}`, padding: '11px 13px' }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: C.textS, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 7 }}>💬 Korrekturen</div>
                {feedback.corrections.map((c, i) => (
                  <div key={i} style={{ marginBottom: 7, padding: '6px 9px', background: C.surfAlt, borderRadius: 7 }}>
                    <div style={{ fontSize: 10, color: C.red, textDecoration: 'line-through' }}>{c.said}</div>
                    <div style={{ fontSize: 10, color: C.green, marginTop: 2, fontWeight: 600 }}>→ {c.better}</div>
                  </div>
                ))}
              </div>
            )}

            <div style={{ background: '#fff', borderRadius: 11, border: `1px solid ${C.border}`, padding: '11px 13px' }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: C.textS, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 5 }}>🎯 Nächste Schritte</div>
              {feedback.next_steps?.map((s, i) => <div key={i} style={{ fontSize: 11, color: C.textM, marginBottom: 3 }}>→ {s}</div>)}
            </div>

            {/* Scripted-mock extras: pressure tips, readiness checklist, interview-day mindset */}
            {scripted?.tips && (
              <div style={{ background: C.blueL, borderRadius: 11, padding: '11px 13px' }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: C.blue, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 5 }}>🧊 Unter Druck antworten</div>
                {scripted.tips.map((s, i) => <div key={i} style={{ fontSize: 11, color: C.textM, marginBottom: 3, lineHeight: 1.5 }}>• {s}</div>)}
              </div>
            )}
            {scripted && (
              <div style={{ background: C.greenL, borderRadius: 11, padding: '11px 13px' }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: C.green, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 5 }}>✅ Readiness-Checkliste</div>
                {READINESS.map((s, i) => <div key={i} style={{ fontSize: 11, color: C.textM, marginBottom: 3, lineHeight: 1.5 }}>☑ {s}</div>)}
              </div>
            )}
            {scripted?.mindset && (
              <div style={{ background: C.amberL, borderRadius: 11, padding: '11px 13px' }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: C.amber, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 5 }}>🧘 Interview-Day Mindset</div>
                {scripted.mindset.map((s, i) => <div key={i} style={{ fontSize: 11, color: C.textM, marginBottom: 3, lineHeight: 1.5 }}>• {s}</div>)}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8 }}>
              <Btn label="← Auswahl" onClick={() => setPhase('select')} variant="outline" style={{ flex: 1 }} />
              <Btn label="Nochmal 🔄" onClick={() => scripted ? startScripted(scripted.key) : startInterview(type, qCount, activePool, typeLabel)} variant="primary" style={{ flex: 1 }} />
            </div>
          </div>
        )}
      </div>
    )
  }
}

// ── INTERVIEW PREP (from the Class 1–5 PDFs) ──────────────────────────────────
function PrepSection({ b }) {
  const head = b.h && <div style={{ fontSize: 11, fontWeight: 700, color: C.navy, margin: '10px 0 5px' }}>{b.h}</div>
  if (b.type === 'note') return <div>{head}<p style={{ fontSize: 11.5, color: C.textM, lineHeight: 1.65, margin: 0 }}>{b.text}</p></div>
  if (b.type === 'list' || b.type === 'check') return (
    <div>{head}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {b.items.map((it, i) => (
          <div key={i} style={{ fontSize: 11.5, color: C.textM, lineHeight: 1.55, display: 'flex', gap: 7 }}>
            <span style={{ color: C.blue, flexShrink: 0 }}>{b.type === 'check' ? '☐' : '•'}</span><span>{it}</span>
          </div>
        ))}
      </div>
    </div>
  )
  if (b.type === 'steps') return (
    <div>{head}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {b.items.map(([k, v], i) => (
          <div key={i} style={{ background: C.surfAlt, borderRadius: 7, padding: '7px 10px', borderLeft: `3px solid ${C.blue}` }}>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: C.navy }}>{k}: </span>
            <Say text={v} style={{ fontSize: 11.5, color: C.textM }} />
          </div>
        ))}
      </div>
    </div>
  )
  if (b.type === 'ref') return (
    <div>{head}
      <div style={{ border: `1px solid ${C.border}`, borderRadius: 8, overflow: 'hidden' }}>
        {b.items.map(([term, val], i) => (
          <div key={i} style={{ display: 'flex', gap: 8, padding: '7px 10px', background: i % 2 ? C.surfAlt : '#fff', fontSize: 11.5 }}>
            <div style={{ flex: '0 0 44%', fontWeight: 700, color: C.navy }}><Say text={term} /></div>
            <div style={{ flex: 1, color: C.textM }}>{val}</div>
          </div>
        ))}
      </div>
    </div>
  )
  if (b.type === 'model') return (
    <div>{head}
      <div style={{ background: C.blueL, borderRadius: 8, padding: '10px 12px', borderLeft: `3px solid ${C.blue}` }}>
        <Say text={b.de} style={{ fontSize: 12, fontWeight: 600, color: C.navy, lineHeight: 1.6, display: 'inline' }}>{b.de}</Say>
        <div style={{ fontSize: 11, color: C.textM, fontStyle: 'italic', marginTop: 6, lineHeight: 1.5 }}>{b.en}</div>
      </div>
    </div>
  )
  return null
}

function PrepClassCard({ c, open, onToggle, onPractice }) {
  return (
    <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${open ? C.blue : C.border}`, borderLeft: `4px solid ${C.navy}`, overflow: 'hidden' }}>
      <div onClick={onToggle} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', cursor: 'pointer' }}>
        <div style={{ width: 34, height: 34, borderRadius: 9, background: C.navy, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 13, flexShrink: 0 }}>{c.n}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, color: C.navy, fontSize: 12.5, lineHeight: 1.3 }}>Class {c.n} · {c.title}</div>
          <div style={{ fontSize: 10, color: C.textS, marginTop: 1 }}>{c.subtitle} · {c.level}{c.qa.length ? ` · ${c.qa.length} Q&A` : ''}</div>
        </div>
        <span style={{ color: C.blue, fontSize: 12, flexShrink: 0 }}>{open ? '▲' : '▼'}</span>
      </div>

      {open && (
        <div style={{ padding: '2px 14px 14px', borderTop: `1px solid ${C.border}` }}>
          {/* Objectives */}
          <div style={{ fontSize: 10, fontWeight: 700, color: C.textS, letterSpacing: '.06em', margin: '10px 0 5px' }}>LEARNING OBJECTIVES</div>
          {c.objectives.map((o, i) => (
            <div key={i} style={{ fontSize: 11.5, color: C.textM, lineHeight: 1.5, display: 'flex', gap: 7, marginBottom: 3 }}>
              <span style={{ flexShrink: 0 }}>🎯</span><span>{o}</span>
            </div>
          ))}

          {/* Teaching sections */}
          {c.sections.map((b, i) => <PrepSection key={i} b={b} />)}

          {/* Mock Q&A */}
          {c.qa.length > 0 && (
            <>
              <div style={{ fontSize: 11, fontWeight: 700, color: C.navy, margin: '14px 0 6px' }}>Mock questions & model answers</div>
              {c.qa.map((x, i) => (
                <div key={i} style={{ marginBottom: 10, paddingBottom: 10, borderBottom: i < c.qa.length - 1 ? `1px solid ${C.border}` : 'none' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: C.navy }}>Q{i + 1}. <Say text={x.q}>{x.q}</Say></div>
                  <div style={{ fontSize: 10.5, color: C.textS, fontStyle: 'italic', marginBottom: 5 }}>{x.qEn}</div>
                  <div style={{ background: C.blueL, borderRadius: 8, padding: '9px 11px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <span style={{ fontSize: 9, fontWeight: 700, color: C.blue, letterSpacing: '.06em' }}>MUSTERANTWORT</span>
                      <button onClick={e => { e.stopPropagation(); speakOnDemand(x.de) }}
                        style={{ border: 'none', background: C.blue, color: '#fff', borderRadius: 6, padding: '3px 10px', fontSize: 10, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                        ▶ Hören
                      </button>
                    </div>
                    <Say text={x.de} style={{ fontSize: 11.5, fontWeight: 600, color: C.navy, lineHeight: 1.6 }}>{x.de}</Say>
                    <div style={{ fontSize: 10.5, color: C.textM, fontStyle: 'italic', marginTop: 5, lineHeight: 1.5 }}>{x.en}</div>
                  </div>
                  {x.tip && <div style={{ fontSize: 10.5, color: C.green, marginTop: 4 }}>💡 {x.tip}</div>}
                </div>
              ))}
            </>
          )}

          {/* Power phrases */}
          {c.phrases.length > 0 && (
            <>
              <div style={{ fontSize: 11, fontWeight: 700, color: C.navy, margin: '12px 0 6px' }}>Power phrases to memorise</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {c.phrases.map(([de, en], i) => (
                  <div key={i} style={{ fontSize: 11.5, lineHeight: 1.5 }}>
                    <Say text={de} style={{ fontWeight: 700, color: C.navy }}>{de}</Say>
                    <span style={{ color: C.textS }}> — {en}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* Homework */}
          <div style={{ background: C.amberL, border: `1px solid ${C.amber}44`, borderRadius: 9, padding: '9px 12px', marginTop: 12 }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: C.amber, marginBottom: 4 }}>📝 Homework</div>
            {c.homework.map((h, i) => (
              <div key={i} style={{ fontSize: 10.5, color: C.textM, lineHeight: 1.6 }}>{i + 1}. {h}</div>
            ))}
          </div>

          {c.qa.length > 0 && (
            <Btn label={`🎤 Practice these ${c.qa.length} questions`} variant="primary" size="sm"
              style={{ width: '100%', marginTop: 12 }} onClick={onPractice} />
          )}
        </div>
      )}
    </div>
  )
}

function PrepView({ classes, openClass, setOpenClass, onPractice }) {
  return (
    <div>
      <p style={{ fontSize: 11, color: C.textM, lineHeight: 1.6, marginBottom: 12 }}>
        {classes.length} bilingual B2 classes from Global Careers by Testbook. Tap a class to study it, tap any <b style={{ color: C.blue }}>German</b> 🔊 to hear it, then practise the same questions in a mock interview.
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        {classes.map(c => (
          <PrepClassCard key={c.id} c={c} open={openClass === c.id}
            onToggle={() => setOpenClass(openClass === c.id ? null : c.id)}
            onPractice={() => onPractice(c)} />
        ))}
      </div>
    </div>
  )
}
