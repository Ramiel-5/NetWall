const express = require("express");
const argon2 = require("argon2");

const router = express.Router();
const Database = require("better-sqlite3");
const path = require("path");

const dbPath = path.join(__dirname, "../database/users.db");
const db = new Database(dbPath);

// GET Login
router.get("/login", (req, res) => {
    if (req.session.user) {
        return res.redirect("/");
    }

    res.render("login", {
        error: null
    });
});

// POST Login
router.post("/login", async (req, res) => {
    try {
        const username = String(req.body.username || "").trim();
        const password = String(req.body.password || "");

        if (!username || !password) {
            return res.status(400).render("login", {
                error: "Username and password are required."
            });
        }

        // Find user
        const user = db.prepare(`
            SELECT id, username, password_hash, role, enabled
            FROM users
            WHERE username = ?
        `).get(username);

        if (!user || user.enabled !== 1) {
            return res.status(401).render("login", {
                error: "Invalid username or password."
            });
        }

        // Verify password
        const passwordValid = await argon2.verify(
            user.password_hash,
            password
        );

        if (!passwordValid) {
            return res.status(401).render("login", {
                error: "Invalid username or password."
            });
        }

        // Regenerate session to prevent session fixation
        req.session.regenerate((error) => {
            if (error) {
                console.error(error);

                return res.status(500).render("login", {
                    error: "Unable to create session."
                });
            }

            // Store user information in session
            req.session.user = {
                id: user.id,
                username: user.username,
                role: user.role
            };

            req.session.save((error) => {
                if (error) {
                    console.error(error);

                    return res.status(500).render("login", {
                        error: "Unable to save session."
                    });
                }

                res.redirect("/");
            });
        });

    } catch (error) {
        console.error("Login error:", error);

        res.status(500).render("login", {
            error: "Internal server error."
        });
    }
});
// POST Logout
router.post("/logout", (req, res) => {
    req.session.destroy((error) => {
        if (error) {
            console.error("Logout error:", error);

            return res.status(500).send("Unable to logout.");
        }

        res.clearCookie("connect.sid", {
            httpOnly: true,
            sameSite: "lax",
            secure: process.env.NODE_ENV === "production"
        });

        res.redirect("/login");
    });
});

module.exports = router;