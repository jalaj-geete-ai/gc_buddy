// assign-roll-number — DB-webhook target for public.admissions in the CRM project
// (lrcimdchhbsgbnvdmpwd). Deployed to THIS project's Edge Functions.
//
// INSERT: assigns the next GCT26xxx roll number, creates the GC Buddy student
// records, writes the roll number back to the CRM, then triggers instant
// generation of the ADMISSION LETTER (the Payment Receipt is generated later, on
// Audit approval).
//
// UPDATE: keeps GC Buddy's copy of the candidate's name and phone in step with
// the CRM. The roll number and the student records used to be written once, at
// insert time, and never again -- so editing a candidate in the admissions
// dashboard changed nothing downstream. When an existing admission record was
// reused for a different candidate, their roll number stayed registered to the
// previous person in GC Buddy and in the attendance portal. That is how
// GCT26563 came to read "MAGHENDRA SHARMA" while the CRM read "nirdosh".
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const GCB_URL = Deno.env.get('SUPABASE_URL')!
const GCB_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const CRM_URL = 'https://lrcimdchhbsgbnvdmpwd.supabase.co'
const CRM_KEY = Deno.env.get('CRM_SERVICE_ROLE_KEY') ?? ''
const DOC_FN_URL = `${GCB_URL.replace('supabase.co', 'functions.supabase.co')}/generate-document`

type Row = Record<string, unknown>

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

// Phone numbers arrive in every shape ("81024 48826", "+91 80955 98701"). Store
// the bare 10-digit number where one is recognisable, so that a phone -> roll
// lookup actually matches.
function tidyPhone(raw: unknown): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '')
  if (!digits) return null
  return digits.length >= 10 ? digits.slice(-10) : digits
}

// ---------------------------------------------------------------------------
// UPDATE: propagate an edited name / phone onto the roll number it belongs to.
// ---------------------------------------------------------------------------
async function syncEdit(gcb: ReturnType<typeof createClient>, record: Row, old: Row | null) {
  const roll = record.roll_number as string | null
  if (!roll) return reply({ skipped: 'admission has no roll number yet' })

  const name = String(record.candidate_name ?? '').trim()
  if (!name) return reply({ skipped: 'no candidate name on the record' })
  const phone = tidyPhone(record.candidate_phone)

  // This webhook sees every stage and payment change too; only act on the two
  // fields GC Buddy actually copies.
  if (old &&
      String(old.candidate_name ?? '').trim() === name &&
      tidyPhone(old.candidate_phone) === phone) {
    return reply({ ok: true, roll_number: roll, changed: false })
  }

  const { error: aErr } = await gcb.from('approved_students')
    .update({ name, ...(phone ? { phone } : {}) })
    .eq('roll_number', roll)

  // student_progress.email holds a phone number for students created by this
  // function, but a real address for some older ones -- only overwrite the former.
  const { data: sp } = await gcb.from('student_progress')
    .select('email').eq('roll_number', roll).maybeSingle()
  const keepEmail = typeof sp?.email === 'string' && sp.email.includes('@')
  const { error: pErr } = await gcb.from('student_progress')
    .update({ name, ...(phone && !keepEmail ? { email: phone } : {}) })
    .eq('roll_number', roll)

  return reply({
    ok: !aErr && !pErr,
    roll_number: roll,
    changed: true,
    name,
    phone,
    approved_students: aErr?.message ?? 'updated',
    student_progress: pErr?.message ?? (keepEmail ? 'name only (kept email address)' : 'updated'),
  }, aErr || pErr ? 500 : 200)
}

Deno.serve(async (req: Request) => {
  const payload = await req.json()
  const record = payload.record as Row | undefined
  if (!record) return reply({ error: 'no record in payload' }, 400)

  const gcb = createClient(GCB_URL, GCB_KEY)

  if ((payload.type ?? 'INSERT') === 'UPDATE') {
    return await syncEdit(gcb, record, (payload.old_record ?? null) as Row | null)
  }

  // -------------------------------------------------------------------------
  // INSERT: mint a roll number and create the student records.
  // -------------------------------------------------------------------------
  const admissionId = record.id
  const candidateName = record.candidate_name as string
  const phone = tidyPhone(record.candidate_phone)

  const { data: maxData } = await gcb.from('approved_students').select('roll_number')
    .like('roll_number', 'GCT26%').order('roll_number', { ascending: false }).limit(1).single()
  let nextNum = 259
  if (maxData?.roll_number) {
    const num = parseInt(String(maxData.roll_number).replace(/^GCT26/, ''))
    if (!isNaN(num)) nextNum = num + 1
  }
  const rollNumber = `GCT26${nextNum}`

  // A clash here used to pass unnoticed: the insert failed, the roll number was
  // still written back to the CRM, and the new candidate silently inherited
  // whoever already held that roll. Stop instead, and say so.
  const { error: insErr } = await gcb.from('approved_students')
    .insert({ roll_number: rollNumber, name: candidateName, phone })
  if (insErr) {
    return reply({
      error: 'roll number already taken — nothing written back to the CRM',
      roll_number: rollNumber, admission_id: admissionId, detail: insErr.message,
    }, 409)
  }
  await gcb.from('student_progress').insert({
    roll_number: rollNumber, name: candidateName,
    email: phone ?? record.candidate_phone, level: 'A1',
  })

  // Write the roll number back to the CRM
  let crmStatus: unknown = 'CRM_KEY_MISSING'
  if (CRM_KEY.length > 0) {
    try {
      const res = await fetch(`${CRM_URL}/rest/v1/admissions?id=eq.${admissionId}`, {
        method: 'PATCH',
        headers: { apikey: CRM_KEY, Authorization: `Bearer ${CRM_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ roll_number: rollNumber }),
      })
      crmStatus = { http: res.status, ok: res.ok }
    } catch (e: unknown) {
      crmStatus = { error: String(e) }
    }
  }

  // Fetch the full admission record and trigger the ADMISSION LETTER (instant)
  let letterResult: unknown = 'SKIPPED'
  if (CRM_KEY.length > 0) {
    try {
      const admRes = await fetch(`${CRM_URL}/rest/v1/admissions?id=eq.${admissionId}&select=*`,
        { headers: { apikey: CRM_KEY, Authorization: `Bearer ${CRM_KEY}` } })
      const admArr = await admRes.json()
      const admission = admArr[0] ?? record
      admission.roll_number = rollNumber // ensure latest roll number is used

      const docRes = await fetch(DOC_FN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GCB_KEY}` },
        body: JSON.stringify({ admission, type: 'letter' }),
      })
      letterResult = await docRes.json()
    } catch (e: unknown) {
      letterResult = { error: String(e) }
    }
  }

  return reply({ success: true, roll_number: rollNumber, crm_writeback: crmStatus, letter: letterResult })
})
