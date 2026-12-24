import { useEffect, useState } from 'react'
import { C } from '../lib/constants'
import { pushSupported, pushPermission, currentSubscription, enablePush, disablePush } from '../lib/push'

// Opt-in toggle for daily practice reminders (Web Push). Hidden where the
// browser can't do push (e.g. iOS Safari before the app is added to the Home
// Screen), so it never shows a control that can't work.
export default function ReminderBell() {
  const [supported] = useState(() => pushSupported())
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    if (!supported) return
    currentSubscription().then(s => setOn(!!s && pushPermission() === 'granted'))
  }, [supported])

  if (!supported) return null

  async function toggle() {
    setBusy(true); setMsg('')
    if (on) {
      await disablePush(); setOn(false); setMsg('Reminders off')
    } else {
      const r = await enablePush()
      if (r.ok) { setOn(true); setMsg('You’ll get a daily practice reminder 🎉') }
      else if (r.reason === 'denied') setMsg('Notifications are blocked in your browser settings')
      else if (r.reason === 'unsupported') setMsg('This device can’t do notifications yet')
      else setMsg('Could not enable — please try again')
    }
    setBusy(false)
  }

  return (
    <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${C.border}`, padding: '12px 14px', marginBottom: 13, display: 'flex', alignItems: 'center', gap: 12 }}>
      <div style={{ fontSize: 22, lineHeight: 1 }}>{on ? '🔔' : '🔕'}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: C.navy }}>Daily practice reminder</div>
        <div style={{ fontSize: 11, color: msg ? C.blue : C.textS, marginTop: 2 }}>
          {msg || (on ? 'On — a gentle nudge once a day' : 'Get a daily nudge to keep your streak alive')}
        </div>
      </div>
      <button onClick={toggle} disabled={busy}
        style={{ flexShrink: 0, padding: '7px 14px', borderRadius: 8, border: 'none', cursor: busy ? 'default' : 'pointer', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, background: on ? C.border : C.navy, color: on ? C.textS : '#fff', opacity: busy ? 0.6 : 1 }}>
        {busy ? '…' : on ? 'Turn off' : 'Turn on'}
      </button>
    </div>
  )
}
