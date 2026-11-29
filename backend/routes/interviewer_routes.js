const express = require('express');
const { promisify } = require('util');
const db = require('../db/connection');
const { requireAuth } = require('../middleware/auth');
const { generateLoginId } = require('../utils/randomId');

// Interviewer self-service: profile (interviewers table) and availability (interview_slots table).
// Every route resolves the interviewer from the auth cookie only:
//   sign_up.login_id (req.user.loginId) → interviewers.user_id → interviewers.interviwers_id
//   → interview_slots.interviewer_id
// No route accepts an interviewer id from the client, so nobody can read or change another
// interviewer's profile or slots. Student booking (payment_routes.js) is not touched: new slots are
// plain 'available' rows that /get/interview-slots and the existing booking flow already understand.

const router = express.Router();
const query = promisify(db.query).bind(db);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const URL_PATTERN = /^https?:\/\/[^\s]+$/i;
const MIN_SLOT_MINUTES = 15;
const MAX_SLOT_MINUTES = 8 * 60;

const PROFILE_COLUMNS = `
    i.interviwers_id AS interviewers_id, i.name, i.company_name, i.job_title, i.interview_title,
    i.description, i.experience_years, i.profile_image_url, i.status
`;

function requireInterviewer(req, res, next) {
    if (req.user.role !== 'interviewer') {
        return res.status(403).json({ message: 'Only interviewers can do this.' });
    }
    return next();
}

router.use(requireAuth, requireInterviewer);

function isProfileComplete(profile) {
    return Boolean(profile && profile.company_name && profile.job_title && profile.interview_title);
}

function formatProfile(row) {
    if (!row) return null;
    return {
        ...row,
        experience_years: row.experience_years === null ? null : Number(row.experience_years)
    };
}

async function getOwnProfile(loginId) {
    const rows = await query(
        `SELECT ${PROFILE_COLUMNS} FROM interviewers i WHERE i.user_id = ? LIMIT 1`,
        [loginId]
    );
    return formatProfile(rows[0]);
}

async function getAccount(loginId) {
    const rows = await query('SELECT name, email FROM sign_up WHERE login_id = ? LIMIT 1', [loginId]);
    return rows[0] || null;
}

// ── Profile ─────────────────────────────────────────────────────────────────

router.get('/profile', async (req, res) => {
    try {
        const [profile, account] = await Promise.all([getOwnProfile(req.user.loginId), getAccount(req.user.loginId)]);
        return res.status(200).json({ profile, account, isComplete: isProfileComplete(profile) });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: 'Something went wrong while loading your profile.' });
    }
});

function cleanText(value, { label, max, required }) {
    if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
        if (required) return { error: `${label} is required.` };
        return { value: null };
    }
    if (typeof value !== 'string') return { error: `${label} must be text.` };
    const trimmed = value.trim();
    if (trimmed.length > max) return { error: `${label} must be ${max} characters or fewer.` };
    return { value: trimmed };
}

function validateProfilePayload(body) {
    const out = {};
    const textFields = [
        ['name', { label: 'Full name', max: 100, required: true }],
        ['company_name', { label: 'Company', max: 150, required: true }],
        ['job_title', { label: 'Current designation', max: 150, required: true }],
        ['interview_title', { label: 'Area of expertise', max: 200, required: true }],
        ['description', { label: 'Professional summary', max: 2000, required: false }]
    ];
    for (const [key, rules] of textFields) {
        const { error, value } = cleanText(body[key], rules);
        if (error) return { error };
        out[key] = value;
    }

    const years = body.experience_years;
    if (years === undefined || years === null || years === '') {
        out.experience_years = null;
    } else {
        const n = Number(years);
        if (!Number.isFinite(n) || n < 0 || n > 60 || Math.round(n * 10) !== n * 10) {
            return { error: 'Years of experience must be a number between 0 and 60 (one decimal place at most).' };
        }
        out.experience_years = n;
    }

    const url = cleanText(body.profile_image_url, { label: 'Profile photo URL', max: 500, required: false });
    if (url.error) return { error: url.error };
    if (url.value && !URL_PATTERN.test(url.value)) {
        return { error: 'Profile photo URL must start with http:// or https://.' };
    }
    out.profile_image_url = url.value;

    return { value: out };
}

router.post('/profile', async (req, res) => {
    const { error, value } = validateProfilePayload(req.body || {});
    if (error) return res.status(400).json({ message: error });

    try {
        // Only profile columns are written; id, interviwers_id, user_id, status and timestamps are system-managed.
        const result = await query(
            `UPDATE interviewers
             SET name = ?, company_name = ?, job_title = ?, interview_title = ?,
                 description = ?, experience_years = ?, profile_image_url = ?
             WHERE user_id = ?`,
            [value.name, value.company_name, value.job_title, value.interview_title,
                value.description, value.experience_years, value.profile_image_url, req.user.loginId]
        );

        if (result.affectedRows === 0) {
            // Account created before signup started creating profiles: create the one missing profile,
            // linked to this account. interviewers.user_id is UNIQUE, so this can never duplicate.
            try {
                await query(
                    `INSERT INTO interviewers
                        (user_id, name, company_name, job_title, interview_title, description, experience_years, profile_image_url, status)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'inactive')`,
                    [req.user.loginId, value.name, value.company_name, value.job_title, value.interview_title,
                        value.description, value.experience_years, value.profile_image_url]
                );
            } catch (insertErr) {
                if (insertErr.code !== 'ER_DUP_ENTRY') throw insertErr;
            }
        }

        const profile = await getOwnProfile(req.user.loginId);
        const account = await getAccount(req.user.loginId);
        return res.status(200).json({ profile, account, isComplete: isProfileComplete(profile) });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: 'Something went wrong while saving your profile.' });
    }
});

// ── Availability (interview_slots) ─────────────────────────────────────────

async function getOwnInterviewerId(loginId) {
    const rows = await query('SELECT interviwers_id FROM interviewers WHERE user_id = ? LIMIT 1', [loginId]);
    return rows[0] ? rows[0].interviwers_id : null;
}

function normalizeTime(value) {
    return value.length === 5 ? `${value}:00` : value;
}

function minutesOf(time) {
    const [h, m] = time.split(':').map(Number);
    return h * 60 + m;
}

function validateSlotPayload(body) {
    const { slot_date: slotDate, start_time: startTime, end_time: endTime } = body || {};
    if (typeof slotDate !== 'string' || !DATE_PATTERN.test(slotDate) || Number.isNaN(new Date(`${slotDate}T00:00:00Z`).getTime())
        || new Date(`${slotDate}T00:00:00Z`).toISOString().slice(0, 10) !== slotDate) {
        return { error: 'Choose a valid date.' };
    }
    if (typeof startTime !== 'string' || !TIME_PATTERN.test(startTime)) return { error: 'Choose a valid start time.' };
    if (typeof endTime !== 'string' || !TIME_PATTERN.test(endTime)) return { error: 'Choose a valid end time.' };

    const start = normalizeTime(startTime);
    const end = normalizeTime(endTime);
    const duration = minutesOf(end) - minutesOf(start);
    if (duration <= 0) return { error: 'End time must be after the start time.' };
    if (duration < MIN_SLOT_MINUTES) return { error: `A slot must be at least ${MIN_SLOT_MINUTES} minutes long.` };
    if (duration > MAX_SLOT_MINUTES) return { error: 'A slot can be at most 8 hours long.' };

    return { value: { slotDate, start, end } };
}

// Upcoming = starts in the future. Booked = has a booking row or is marked booked. Removed (cancelled) slots are hidden.
const SLOT_SELECT = `
    SELECT s.interview_slots_id AS id,
           DATE_FORMAT(s.slot_date, '%Y-%m-%d') AS slot_date,
           TIME_FORMAT(s.start_time, '%H:%i') AS start_time,
           TIME_FORMAT(s.end_time, '%H:%i') AS end_time,
           TIMESTAMPDIFF(MINUTE, TIMESTAMP(s.slot_date, s.start_time), TIMESTAMP(s.slot_date, s.end_time)) AS duration_minutes,
           s.status,
           (s.status = 'booked' OR EXISTS (
               SELECT 1 FROM company_interview_applications cia WHERE cia.slot_id = s.interview_slots_id
           )) AS is_booked,
           (TIMESTAMP(s.slot_date, s.start_time) <= NOW()) AS is_past
    FROM interview_slots s
`;

function formatSlot(row) {
    return { ...row, is_booked: Boolean(row.is_booked), is_past: Boolean(row.is_past) };
}

async function getOwnSlot(interviewerId, slotId) {
    const rows = await query(`${SLOT_SELECT} WHERE s.interviewer_id = ? AND s.interview_slots_id = ? LIMIT 1`, [interviewerId, slotId]);
    return rows[0] ? formatSlot(rows[0]) : null;
}

async function isInFuture(slotDate, start) {
    const rows = await query('SELECT (TIMESTAMP(?, ?) > NOW()) AS future', [slotDate, start]);
    return Boolean(rows[0] && rows[0].future);
}

async function hasOverlap(interviewerId, { slotDate, start, end }, excludeSlotId) {
    const rows = await query(
        `SELECT 1 FROM interview_slots
         WHERE interviewer_id = ? AND slot_date = ? AND status IN ('available', 'booked')
           AND start_time < ? AND end_time > ? AND interview_slots_id <> ?
         LIMIT 1`,
        [interviewerId, slotDate, end, start, excludeSlotId || '']
    );
    return rows.length > 0;
}

function explainLockedSlot(slot) {
    if (!slot) return { status: 404, message: 'This slot could not be found.' };
    if (slot.is_booked) return { status: 409, message: 'A student has booked this slot, so it can\'t be changed or removed. Contact the Ahead team if you need to reschedule.' };
    if (slot.status === 'cancelled') return { status: 409, message: 'This slot has already been removed.' };
    if (slot.is_past) return { status: 409, message: 'Past slots can\'t be changed.' };
    return { status: 409, message: 'This slot can\'t be changed right now.' };
}

async function withInterviewer(req, res, next) {
    try {
        const interviewerId = await getOwnInterviewerId(req.user.loginId);
        if (!interviewerId) {
            return res.status(409).json({ message: 'Complete your profile first, then add your availability.' });
        }
        req.interviewerId = interviewerId;
        return next();
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: 'Something went wrong while loading your availability.' });
    }
}

router.get('/slots', async (req, res) => {
    try {
        const interviewerId = await getOwnInterviewerId(req.user.loginId);
        if (!interviewerId) return res.status(200).json({ slots: [] });

        const rows = await query(
            `${SLOT_SELECT} WHERE s.interviewer_id = ? AND s.status <> 'cancelled'
             ORDER BY s.slot_date ASC, s.start_time ASC`,
            [interviewerId]
        );
        return res.status(200).json({ slots: rows.map(formatSlot) });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: 'Something went wrong while loading your availability.' });
    }
});

router.post('/slots', withInterviewer, async (req, res) => {
    const { error, value } = validateSlotPayload(req.body);
    if (error) return res.status(400).json({ message: error });

    try {
        if (!(await isInFuture(value.slotDate, value.start))) {
            return res.status(400).json({ message: 'Choose a time in the future.' });
        }

        const slotId = generateLoginId();
        // Single statement: inserts only if no active slot of this interviewer overlaps the new one.
        const result = await query(
            `INSERT INTO interview_slots (interview_slots_id, interviewer_id, slot_date, start_time, end_time, status)
             SELECT ?, ?, ?, ?, ?, 'available' FROM DUAL
             WHERE NOT EXISTS (
                 SELECT 1 FROM interview_slots
                 WHERE interviewer_id = ? AND slot_date = ? AND status IN ('available', 'booked')
                   AND start_time < ? AND end_time > ?
             )`,
            [slotId, req.interviewerId, value.slotDate, value.start, value.end,
                req.interviewerId, value.slotDate, value.end, value.start]
        );
        if (result.affectedRows === 0) {
            return res.status(409).json({ message: 'This overlaps a slot you\'ve already added for that day.' });
        }

        const slot = await getOwnSlot(req.interviewerId, slotId);
        return res.status(201).json({ slot });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: 'Something went wrong while adding this slot.' });
    }
});

router.post('/slots/:slotId/update', withInterviewer, async (req, res) => {
    const { slotId } = req.params;
    if (!UUID_PATTERN.test(slotId)) return res.status(404).json({ message: 'This slot could not be found.' });

    const { error, value } = validateSlotPayload(req.body);
    if (error) return res.status(400).json({ message: error });

    try {
        const existing = await getOwnSlot(req.interviewerId, slotId);
        if (!existing || existing.is_booked || existing.status !== 'available' || existing.is_past) {
            const { status, message } = explainLockedSlot(existing);
            return res.status(status).json({ message });
        }
        if (!(await isInFuture(value.slotDate, value.start))) {
            return res.status(400).json({ message: 'Choose a time in the future.' });
        }
        if (await hasOverlap(req.interviewerId, value, slotId)) {
            return res.status(409).json({ message: 'This overlaps another slot you\'ve added for that day.' });
        }

        // Conditional update: only changes the slot if it is still this interviewer's, still available and still unbooked.
        const result = await query(
            `UPDATE interview_slots s
             SET s.slot_date = ?, s.start_time = ?, s.end_time = ?
             WHERE s.interview_slots_id = ? AND s.interviewer_id = ? AND s.status = 'available'
               AND NOT EXISTS (SELECT 1 FROM company_interview_applications cia WHERE cia.slot_id = s.interview_slots_id)`,
            [value.slotDate, value.start, value.end, slotId, req.interviewerId]
        );
        if (result.affectedRows === 0) {
            const { status, message } = explainLockedSlot(await getOwnSlot(req.interviewerId, slotId));
            return res.status(status).json({ message });
        }

        const slot = await getOwnSlot(req.interviewerId, slotId);
        return res.status(200).json({ slot });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: 'Something went wrong while updating this slot.' });
    }
});

// Removing a slot marks it 'cancelled' (the existing status for withdrawn slots) instead of deleting the row,
// so no history is lost and no foreign key can break. Booked slots can't be removed.
router.post('/slots/:slotId/remove', withInterviewer, async (req, res) => {
    const { slotId } = req.params;
    if (!UUID_PATTERN.test(slotId)) return res.status(404).json({ message: 'This slot could not be found.' });

    try {
        const result = await query(
            `UPDATE interview_slots s
             SET s.status = 'cancelled'
             WHERE s.interview_slots_id = ? AND s.interviewer_id = ? AND s.status = 'available'
               AND TIMESTAMP(s.slot_date, s.start_time) > NOW()
               AND NOT EXISTS (SELECT 1 FROM company_interview_applications cia WHERE cia.slot_id = s.interview_slots_id)`,
            [slotId, req.interviewerId]
        );
        if (result.affectedRows === 0) {
            const { status, message } = explainLockedSlot(await getOwnSlot(req.interviewerId, slotId));
            return res.status(status).json({ message });
        }
        return res.status(200).json({ message: 'Slot removed.', id: slotId });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ message: 'Something went wrong while removing this slot.' });
    }
});

module.exports = router;
