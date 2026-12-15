const Database = require("better-sqlite3");
const argon2 = require("argon2");
const readline = require("readline");

const db = new Database("./database/users.db");

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

async function createAdmin() {
    try {
        const username = await new Promise(resolve => {
            rl.question("Username: ", resolve);
        });

        const password = await new Promise(resolve => {
            rl.question("Password: ", resolve);
        });

        if (!username.trim() || !password) {
            console.log("Username and password are required.");
            return;
        }

        const passwordHash = await argon2.hash(password, {
            type: argon2.argon2id
        });

        db.prepare(`
            INSERT INTO users (
                username,
                password_hash,
                role,
                enabled
            )
            VALUES (?, ?, 'admin', 1)
        `).run(username.trim(), passwordHash);

        console.log("Admin account created successfully.");

    } catch (error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
            console.log("Username already exists.");
        } else {
            console.error(error);
        }
    } finally {
        db.close();
        rl.close();
    }
}

createAdmin();
