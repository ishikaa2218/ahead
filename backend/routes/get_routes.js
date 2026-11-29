const express = require('express');
const db = require('../db/connection');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/me', requireAuth, (req, res) => {
    return res.status(200).json(req.user);
});

router.get('/interviewers', (req, res) => {
    const sql = `
        SELECT interviwers_id AS interviewers_id, name, company_name, job_title, interview_title,
               description, experience_years, profile_image_url
        FROM interviewers
        WHERE status = ?
        ORDER BY name ASC
    `;

    db.query(sql, ['active'], (err, rows) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ message: 'Something went wrong while fetching interviewers.' });
        }

        return res.status(200).json(rows);
    });
});

router.get('/interview-slots', (req, res) => {
    const sql = `
        SELECT interview_slots_id, interviewer_id, DATE_FORMAT(slot_date, '%Y-%m-%d') AS slot_date, start_time, end_time
        FROM interview_slots
        WHERE status = ?
        ORDER BY slot_date ASC, start_time ASC
    `;

    db.query(sql, ['available'], (err, rows) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ message: 'Something went wrong while fetching interview slots.' });
        }

        return res.status(200).json(rows);
    });
});

router.get('/my-interviews', requireAuth, (req, res) => {
    const userId = req.user.loginId;

    const aiSql = `
        SELECT
            aia.ai_interview_applications_id AS id,
            aia.target_role,
            aia.domain,
            aia.level,
            COALESCE(ss.status, aia.status) AS status,
            DATE_FORMAT(aia.scheduled_at, '%Y-%m-%dT%H:%i:%s') AS scheduled_at,
            DATE_FORMAT(aia.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
            (fb.id IS NOT NULL) AS has_feedback
        FROM ai_interview_applications aia
        LEFT JOIN (
            SELECT s2.ai_interview_applications_id, s2.ai_interview_session_status_id, s2.status
            FROM ai_interview_session_status s2
            JOIN (
                SELECT ai_interview_applications_id, MAX(id) AS latest_id
                FROM ai_interview_session_status
                GROUP BY ai_interview_applications_id
            ) latest ON latest.latest_id = s2.id
        ) ss ON ss.ai_interview_applications_id = aia.ai_interview_applications_id
        LEFT JOIN ai_interview_feedback fb ON fb.ai_interview_session_status_id = ss.ai_interview_session_status_id
        WHERE aia.user_id = ?
        ORDER BY aia.created_at DESC
    `;

    const companySql = `
        SELECT
            cia.company_interview_applications_id AS id,
            cia.interviewee_job_role AS target_role,
            cia.domain,
            cia.level,
            cia.status,
            DATE_FORMAT(cia.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
            iv.name AS interviewer_name,
            iv.company_name AS interviewer_company,
            DATE_FORMAT(islot.slot_date, '%Y-%m-%d') AS slot_date,
            islot.start_time,
            islot.end_time
        FROM company_interview_applications cia
        LEFT JOIN interviewers iv ON iv.interviwers_id = cia.interviewer_id
        LEFT JOIN interview_slots islot ON islot.interview_slots_id = cia.slot_id
        WHERE cia.user_id = ?
        ORDER BY cia.created_at DESC
    `;

    db.query(aiSql, [userId], (aiErr, aiRows) => {
        if (aiErr) {
            console.error(aiErr);
            return res.status(500).json({ message: 'Something went wrong while fetching your dashboard.' });
        }

        db.query(companySql, [userId], (companyErr, companyRows) => {
            if (companyErr) {
                console.error(companyErr);
                return res.status(500).json({ message: 'Something went wrong while fetching your dashboard.' });
            }

            return res.status(200).json({
                aiInterviews: aiRows.map((row) => ({ ...row, has_feedback: Boolean(row.has_feedback) })),
                companyInterviews: companyRows
            });
        });
    });
});

// Interviewer dashboard: Real Room interviews students have booked with the logged-in interviewer.
// The interviewer is resolved from the auth cookie only (interviewers.user_id = sign_up.login_id),
// never from a request parameter, so one interviewer can't read another's bookings.
// Only bookings backed by a verified Razorpay payment are returned.
router.get('/interviewer-interviews', requireAuth, (req, res) => {
    if (req.user.role !== 'interviewer') {
        return res.status(403).json({ message: 'Only interviewers can view this dashboard.' });
    }

    const interviewerSql = `
        SELECT interviwers_id AS interviewers_id, name, company_name, job_title, interview_title
        FROM interviewers
        WHERE user_id = ?
        LIMIT 1
    `;

    const interviewsSql = `
        SELECT
            cia.company_interview_applications_id AS id,
            cia.status,
            DATE_FORMAT(cia.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
            cia.slot_id,
            DATE_FORMAT(islot.slot_date, '%Y-%m-%d') AS slot_date,
            islot.start_time,
            islot.end_time,
            TIMESTAMPDIFF(MINUTE, TIMESTAMP(islot.slot_date, islot.start_time), TIMESTAMP(islot.slot_date, islot.end_time)) AS duration_minutes,
            su.name AS student_name,
            su.email AS student_email,
            cia.interviewee_job_role AS target_role,
            cia.domain,
            cia.level,
            cia.job_description,
            cia.experience_years,
            cia.resume_url,
            cia.linkedin_url,
            cia.portfolio_url,
            cia.additional_information
        FROM company_interview_applications cia
        JOIN interview_slots islot ON islot.interview_slots_id = cia.slot_id
        JOIN sign_up su ON su.login_id = cia.user_id
        WHERE cia.interviewer_id = ?
          AND cia.status IN ('confirmed', 'completed', 'cancelled')
          AND EXISTS (
              SELECT 1 FROM razorpay_transactions rzt
              WHERE rzt.application_id = cia.company_interview_applications_id
                AND rzt.application_type = 'company_interview'
                AND rzt.status IN ('authorized', 'captured')
          )
        ORDER BY islot.slot_date ASC, islot.start_time ASC
    `;

    db.query(interviewerSql, [req.user.loginId], (interviewerErr, interviewerRows) => {
        if (interviewerErr) {
            console.error(interviewerErr);
            return res.status(500).json({ message: 'Something went wrong while fetching your dashboard.' });
        }

        const interviewer = interviewerRows[0];
        if (!interviewer) {
            // Account exists but hasn't been linked to an interviewer profile yet.
            return res.status(200).json({ interviewer: null, upcomingInterviews: [], pastInterviews: [] });
        }

        db.query(interviewsSql, [interviewer.interviewers_id], (interviewsErr, rows) => {
            if (interviewsErr) {
                console.error(interviewsErr);
                return res.status(500).json({ message: 'Something went wrong while fetching your dashboard.' });
            }

            const interviews = rows.map((row) => ({
                ...row,
                experience_years: row.experience_years === null ? null : Number(row.experience_years)
            }));

            return res.status(200).json({
                interviewer,
                upcomingInterviews: interviews.filter((row) => row.status === 'confirmed'),
                pastInterviews: interviews.filter((row) => row.status !== 'confirmed').reverse()
            });
        });
    });
});

module.exports = router;
