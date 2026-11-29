const express = require('express');
const db = require('../db/connection');
const { hashPassword, verifyPassword } = require('../utils/password');
const { signAuthToken, TOKEN_COOKIE_NAME, TOKEN_COOKIE_MAX_AGE_MS } = require('../utils/jwt');
const { generateLoginId } = require("../utils/randomId");

const router = express.Router();
const isProduction = process.env.NODE_ENV === 'production';

const AUTH_COOKIE_OPTIONS = {
    httpOnly: true,
    sameSite: isProduction ? 'none' : 'lax',
    secure: isProduction,
    maxAge: TOKEN_COOKIE_MAX_AGE_MS
};

const ALLOWED_ROLES = ['student', 'interviewer'];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post('/signup-details', (req, res) => {
    const { name, email, password, role } = req.body;

    if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ message: 'Name is required.' });
    }
    if (typeof email !== 'string' || !EMAIL_PATTERN.test(email)) {
        return res.status(400).json({ message: 'A valid email is required.' });
    }
    if (typeof password !== 'string' || password.length < 8) {
        return res.status(400).json({ message: 'Password must be at least 8 characters long.' });
    }
    if (typeof role !== 'string' || !ALLOWED_ROLES.includes(role)) {
        return res.status(400).json({ message: 'Role must be either student or interviewer.' });
    }

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const hashedPassword = hashPassword(password);
    const loginId = generateLoginId();

    const sql = 'INSERT INTO sign_up (login_id, name, email, password, role) VALUES (?,?, ?, ?, ?)';

    if (role === 'interviewer') {
        return createInterviewerAccount(res, sql, { loginId, cleanName, cleanEmail, hashedPassword, role });
    }

    db.query(sql, [loginId, cleanName, cleanEmail, hashedPassword, role], (err, result) => {
        if (err) {
            if (err.code === 'ER_DUP_ENTRY') {
                return res.status(409).json({ message: 'An account with this email already exists.' });
            }
            console.error(err);
            return res.status(500).json({ message: 'Something went wrong while creating your account.' });
        }

        return res.status(201).json({
            id: result.insertId,
            login_id: loginId,
            name: cleanName,
            email: cleanEmail,
            role
        });
    });
});

// Interviewer signup creates the sign_up account and its interviewers profile together, in one
// transaction, so an interviewer never exists without a profile (or a profile without an account).
// The profile is linked by interviewers.user_id = sign_up.login_id, which is how the interviewer
// dashboard finds it. Signup only collects a name, so company/job title/interview title start empty
// and the profile starts 'inactive': it stays off the public booking list until the Ahead team fills
// in those details and sets it to 'active'. The dashboard works either way.
// No duplicates: sign_up.email and interviewers.user_id are both UNIQUE, and a repeat signup with the
// same email fails on the first insert before any profile is written.
function createInterviewerAccount(res, signupSql, { loginId, cleanName, cleanEmail, hashedPassword, role }) {
    const fail = (err) => {
        db.rollback(() => {
            if (err.code === 'ER_DUP_ENTRY') {
                return res.status(409).json({ message: 'An account with this email already exists.' });
            }
            console.error(err);
            return res.status(500).json({ message: 'Something went wrong while creating your account.' });
        });
    };

    db.beginTransaction((txErr) => {
        if (txErr) {
            console.error(txErr);
            return res.status(500).json({ message: 'Something went wrong while creating your account.' });
        }

        db.query(signupSql, [loginId, cleanName, cleanEmail, hashedPassword, role], (signupErr, result) => {
            if (signupErr) return fail(signupErr);

            const profileSql = `INSERT INTO interviewers (user_id, name, company_name, job_title, interview_title, status)
                                VALUES (?, ?, '', '', '', 'inactive')`;
            db.query(profileSql, [loginId, cleanName], (profileErr) => {
                if (profileErr) return fail(profileErr);

                db.commit((commitErr) => {
                    if (commitErr) return fail(commitErr);

                    return res.status(201).json({
                        id: result.insertId,
                        login_id: loginId,
                        name: cleanName,
                        email: cleanEmail,
                        role
                    });
                });
            });
        });
    });
}

router.post('/login-details', (req, res) => {
    const { email, password, role } = req.body;

    if (typeof email !== 'string' || !EMAIL_PATTERN.test(email)) {
        return res.status(400).json({ message: 'A valid email is required.' });
    }
    if (typeof password !== 'string' || !password) {
        return res.status(400).json({ message: 'Password is required.' });
    }
    if (typeof role !== 'string' || !ALLOWED_ROLES.includes(role)) {
        return res.status(400).json({ message: 'Role must be either student or interviewer.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const sql = 'SELECT id, login_id, name, email, password, role, status FROM sign_up WHERE email = ? LIMIT 1';

    db.query(sql, [cleanEmail], (err, rows) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ message: 'Something went wrong while logging you in.' });
        }

        const account = rows[0];
        const isPasswordValid = account ? verifyPassword(password, account.password) : false;

        if (!account || !isPasswordValid || account.role !== role) {
            return res.status(401).json({ message: 'Invalid email, password, or role.' });
        }

        if (account.status !== 'active') {
            return res.status(403).json({ message: 'This account is inactive. Please contact support.' });
        }

        const authUser = {
            id: account.id,
            loginId: account.login_id,
            name: account.name,
            email: account.email,
            role: account.role
        };

        const token = signAuthToken(authUser);
        res.cookie(TOKEN_COOKIE_NAME, token, AUTH_COOKIE_OPTIONS);

        return res.status(200).json(authUser);
    });
});

router.post('/logout', (req, res) => {
    res.clearCookie(TOKEN_COOKIE_NAME, AUTH_COOKIE_OPTIONS);
    return res.status(200).json({ message: 'Logged out.' });
});

router.post('/reset-password', (req, res) => {
    const { email, role, newPassword } = req.body;

    if (typeof email !== 'string' || !EMAIL_PATTERN.test(email)) {
        return res.status(400).json({ message: 'A valid email is required.' });
    }
    if (typeof role !== 'string' || !ALLOWED_ROLES.includes(role)) {
        return res.status(400).json({ message: 'Role must be either student or interviewer.' });
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
        return res.status(400).json({ message: 'Password must be at least 8 characters long.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const findSql = 'SELECT id, status FROM sign_up WHERE email = ? AND role = ? LIMIT 1';

    db.query(findSql, [cleanEmail, role], (err, rows) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ message: 'Something went wrong while resetting your password.' });
        }

        const account = rows[0];
        if (!account) {
            return res.status(404).json({ message: 'No account found with that email and role.' });
        }
        if (account.status !== 'active') {
            return res.status(403).json({ message: 'This account is inactive. Please contact support.' });
        }

        const hashedPassword = hashPassword(newPassword);
        const updateSql = 'UPDATE sign_up SET password = ? WHERE id = ?';

        db.query(updateSql, [hashedPassword, account.id], (updateErr) => {
            if (updateErr) {
                console.error(updateErr);
                return res.status(500).json({ message: 'Something went wrong while resetting your password.' });
            }

            return res.status(200).json({ message: 'Password updated successfully.' });
        });
    });
});

// AI interview and company interview bookings are created only after a successful payment —
// see routes/payment_routes.js (POST /payments/ai-interview/verify and /payments/company-interview/verify).
// There are intentionally no direct "create booking" routes here: creating one without going
// through payment verification would let someone reserve an interview slot for free.

module.exports = router;
