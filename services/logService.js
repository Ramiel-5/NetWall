const fs = require("fs/promises");
const path = require("path");
const { spawn } = require("child_process");
const { randomUUID } = require("crypto");

// ==================================================
// CONFIGURATION
// ==================================================

const LOG_DIR = path.join(__dirname, "..", "data", "logs");

const FIREWALL_DIR = path.join(LOG_DIR, "firewall");
const SYSTEM_DIR = path.join(LOG_DIR, "system");

const CURSOR_FILE = path.join(LOG_DIR, "cursor.json");

const MAX_ENTRIES_PER_FILE = 1500;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 2000;

const COLLECTOR_RESTART_DELAY = 3000;

const SOURCES = {
    firewall: {
        directory: FIREWALL_DIR,
        prefix: "firewall"
    },

    system: {
        directory: SYSTEM_DIR,
        prefix: "system"
    }
};

// ==================================================
// STATE
// ==================================================

const collectors = {};
const restartTimers = {};
const writeQueues = {};

let cursorQueue = Promise.resolve();

let cursorData = {
    firewall: null,
    system: null
};

let initialized = false;
let stopping = false;

// ==================================================
// INITIALIZATION
// ==================================================

async function initializeLogStorage() {

    await fs.mkdir(FIREWALL_DIR, {
        recursive: true,
        mode: 0o700
    });

    await fs.mkdir(SYSTEM_DIR, {
        recursive: true,
        mode: 0o700
    });

    try {

        const content = await fs.readFile(
            CURSOR_FILE,
            "utf8"
        );

        const parsed = JSON.parse(content);

        cursorData = {
            firewall: parsed.firewall || null,
            system: parsed.system || null
        };

    } catch (error) {

        if (error.code !== "ENOENT") {
            throw error;
        }

        await saveCursors();

    }

    initialized = true;
}

// ==================================================
// SAVE JOURNAL CURSORS
// ==================================================

async function saveCursors() {

    const operation = async () => {

        const tempFile =
            `${CURSOR_FILE}.${randomUUID()}.tmp`;

        try {

            await fs.writeFile(
                tempFile,
                JSON.stringify(cursorData, null, 4),
                {
                    encoding: "utf8",
                    mode: 0o600
                }
            );

            await fs.rename(
                tempFile,
                CURSOR_FILE
            );

        } catch (error) {

            await fs.rm(tempFile, {
                force: true
            }).catch(() => {});

            throw error;
        }

    };

    const result = cursorQueue.then(operation);

    cursorQueue = result.catch(error => {
        console.error("[LOG] Cursor write error:", error);
    });

    return result;
}

// ==================================================
// FILE MANAGEMENT
// ==================================================

async function getCurrentLogFile(type) {

    const source = SOURCES[type];

    if (!source) {
        throw new Error(`Invalid log type: ${type}`);
    }

    const files = await fs.readdir(
        source.directory
    );

    const pattern = new RegExp(
        `^${source.prefix}-\\d{6}\\.log$`
    );

    const logFiles = files
        .filter(file => pattern.test(file))
        .sort();

    if (!logFiles.length) {

        return {
            file: `${source.prefix}-000001.log`,
            count: 0
        };

    }

    const latest = logFiles[logFiles.length - 1];

    const filePath = path.join(
        source.directory,
        latest
    );

    const content = await fs.readFile(
        filePath,
        "utf8"
    );

    const count = content
        .split("\n")
        .filter(Boolean)
        .length;

    if (count >= MAX_ENTRIES_PER_FILE) {

        const match = latest.match(
            /-(\d+)\.log$/
        );

        const number = Number(match[1]) + 1;

        return {
            file: `${source.prefix}-${String(number).padStart(6, "0")}.log`,
            count: 0
        };

    }

    return {
        file: latest,
        count
    };
}

// ==================================================
// WRITE LOG
// ==================================================

async function appendLog(type, entry) {

    if (!SOURCES[type]) {
        throw new Error(`Invalid log type: ${type}`);
    }

    const operation = async () => {

        const source = SOURCES[type];

        const current = await getCurrentLogFile(type);

        const filePath = path.join(
            source.directory,
            current.file
        );

        const line = `${JSON.stringify(entry)}\n`;

        await fs.appendFile(
            filePath,
            line,
            {
                encoding: "utf8",
                mode: 0o600
            }
        );

    };

    const previous =
        writeQueues[type] || Promise.resolve();

    const result = previous.then(operation);

    writeQueues[type] = result.catch(error => {

        console.error(
            `[LOG] ${type} write error:`,
            error
        );

    });

    return result;
}

// ==================================================
// PARSE JOURNAL ENTRY
// ==================================================

function formatTimestamp(timestamp) {

    const value = Number(timestamp);

    if (!Number.isFinite(value)) {
        return new Date().toISOString();
    }

    // Journal realtime timestamp uses microseconds.
    return new Date(value / 1000).toISOString();
}

// ==================================================
// PRIORITY
// ==================================================

function normalizePriority(value) {

    const priority = Number(value);

    return Number.isInteger(priority) &&
        priority >= 0 &&
        priority <= 7
        ? priority
        : 6;
}

// ==================================================
// KEY VALUE PARSER
// ==================================================

function parseKeyValueMessage(message) {

    const fields = {};

    const regex =
        /\b(IN|OUT|SRC|DST|PROTO|SPT|DPT|LEN|TTL|ACTION|RULE|IFACE|DIR)=("[^"]*"|\S+)/g;

    for (const match of message.matchAll(regex)) {

        fields[match[1]] = match[2].replace(
            /^"|"$/g,
            ""
        );

    }

    return fields;
}

// ==================================================
// FIREWALL LOG PARSER
// ==================================================

function parseFirewallEntry(entry) {

    const message = String(
        entry.MESSAGE || ""
    );

    if (!message.includes("NETWALL:")) {
        return null;
    }

    const fields = parseKeyValueMessage(message);

    return {

        id: randomUUID(),

        time: formatTimestamp(
            entry.__REALTIME_TIMESTAMP
        ),

        type: "firewall",

        rule: fields.RULE || null,

        action: (
            fields.ACTION || "unknown"
        ).toLowerCase(),

        direction: (
            fields.DIR || "unknown"
        ).toLowerCase(),

        interface:
            fields.IFACE ||
            fields.IN ||
            fields.OUT ||
            null,

        inputInterface: fields.IN || null,

        outputInterface: fields.OUT || null,

        protocol: (
            fields.PROTO || "unknown"
        ).toLowerCase(),

        source: fields.SRC || null,

        sourcePort: fields.SPT || null,

        destination: fields.DST || null,

        destinationPort: fields.DPT || null,

        length: fields.LEN || null,

        ttl: fields.TTL || null,

        message

    };
}

// ==================================================
// SYSTEM LOG PARSER
// ==================================================

function parseSystemEntry(entry) {

    return {

        id: randomUUID(),

        time: formatTimestamp(
            entry.__REALTIME_TIMESTAMP
        ),

        type: "system",

        severity: normalizePriority(
            entry.PRIORITY
        ),

        service:
            entry.SYSLOG_IDENTIFIER ||
            entry._SYSTEMD_UNIT ||
            entry._COMM ||
            "system",

        process: entry._COMM || null,

        unit: entry._SYSTEMD_UNIT || null,

        message: String(
            entry.MESSAGE || ""
        )

    };
}

// ==================================================
// PROCESS JOURNAL ENTRY
// ==================================================

async function processJournalEntry(type, entry) {

    const cursor = entry.__CURSOR;

    try {

        if (type === "firewall") {

            const parsed = parseFirewallEntry(entry);

            if (parsed) {
                await appendLog("firewall", parsed);
            }

        } else if (type === "system") {

            const parsed = parseSystemEntry(entry);

            await appendLog("system", parsed);

        }

        // Advance cursor even when a kernel entry
        // is not a NetWall firewall log.
        if (cursor) {

            cursorData[type] = cursor;

            await saveCursors();

        }

    } catch (error) {

        console.error(
            `[LOG] Failed to process ${type} journal entry:`,
            error
        );

    }
}

// ==================================================
// JOURNAL COLLECTOR
// ==================================================

function startCollector(type) {

    if (stopping) {
        return;
    }

    if (collectors[type]) {
        return;
    }

    if (!SOURCES[type]) {
        throw new Error(`Invalid collector type: ${type}`);
    }

    const args = [
        "--no-pager",
        "--follow",
        "--output=json"
    ];

    if (type === "firewall") {
        args.push("-k");
    }

    if (cursorData[type]) {

        args.push(
            "--after-cursor",
            cursorData[type]
        );

    } else {

        // First startup: collect new entries only.
        // Avoid importing the entire old system journal.
        args.push("-n", "0");

    }

    console.log(
        `[LOG] Starting ${type} collector...`
    );

    const child = spawn(
        "journalctl",
        args,
        {
            stdio: [
                "ignore",
                "pipe",
                "pipe"
            ]
        }
    );

    collectors[type] = child;

    let buffer = "";

    // Serialize processing to preserve journal order.
    let processing = Promise.resolve();

    child.stdout.setEncoding("utf8");

    child.stdout.on("data", chunk => {

        buffer += chunk;

        const lines = buffer.split("\n");

        buffer = lines.pop();

        for (const line of lines) {

            if (!line.trim()) {
                continue;
            }

            let entry;

            try {

                entry = JSON.parse(line);

            } catch {

                console.error(
                    `[LOG] Invalid JSON from ${type} journal.`
                );

                continue;
            }

            processing = processing.then(() =>
                processJournalEntry(type, entry)
            );

        }

    });

    child.stderr.setEncoding("utf8");

    child.stderr.on("data", data => {

        const message = data.toString().trim();

        if (message) {

            console.error(
                `[LOG] journalctl ${type}:`,
                message
            );

        }

    });

    child.on("error", error => {

        console.error(
            `[LOG] ${type} collector error:`,
            error
        );

    });

    child.on("close", async (code, signal) => {

        if (collectors[type] === child) {
            collectors[type] = null;
        }

        // Finish queued entries before restarting.
        await processing.catch(error => {

            console.error(
                `[LOG] ${type} processing error:`,
                error
            );

        });

        if (stopping) {
            return;
        }

        console.error(
            `[LOG] ${type} collector stopped. ` +
            `Code: ${code}, Signal: ${signal}.`
        );

        scheduleCollectorRestart(type);

    });

}

// ==================================================
// RESTART COLLECTOR
// ==================================================

function scheduleCollectorRestart(type) {

    if (stopping) {
        return;
    }

    if (restartTimers[type]) {
        return;
    }

    restartTimers[type] = setTimeout(() => {

        restartTimers[type] = null;

        if (!stopping) {
            startCollector(type);
        }

    }, COLLECTOR_RESTART_DELAY);

}

// ==================================================
// READ LOG FILES
// ==================================================

function normalizeLimit(value) {

    const limit = Number.parseInt(value, 10);

    if (!Number.isFinite(limit)) {
        return DEFAULT_LIMIT;
    }

    return Math.min(
        Math.max(limit, 1),
        MAX_LIMIT
    );
}

async function readLogFiles(type, options = {}) {

    const source = SOURCES[type];

    if (!source) {
        throw new Error(`Invalid log type: ${type}`);
    }

    const limit = normalizeLimit(options.limit);

    const files = await fs.readdir(
        source.directory
    );

    const pattern = new RegExp(
        `^${source.prefix}-\\d{6}\\.log$`
    );

    const logFiles = files
        .filter(file => pattern.test(file))
        .sort()
        .reverse();

    const logs = [];

    for (const file of logFiles) {

        if (logs.length >= limit) {
            break;
        }

        const filePath = path.join(
            source.directory,
            file
        );

        const content = await fs.readFile(
            filePath,
            "utf8"
        );

        const entries = content
            .split("\n")
            .filter(Boolean)
            .reverse();

        for (const line of entries) {

            if (logs.length >= limit) {
                break;
            }

            try {

                logs.push(JSON.parse(line));

            } catch {

                // Ignore incomplete or corrupted lines.

            }

        }

    }

    return logs;
}

// ==================================================
// FILTERS
// ==================================================

function filterLogs(logs, options = {}) {

    let result = logs;

    if (options.search) {

        const search = String(
            options.search
        ).toLowerCase();

        result = result.filter(log =>
            JSON.stringify(log)
                .toLowerCase()
                .includes(search)
        );

    }

    if (options.action) {

        const action = String(
            options.action
        ).toLowerCase();

        result = result.filter(log =>
            log.action === action
        );

    }

    if (options.interface) {

        result = result.filter(log =>
            log.interface === options.interface ||
            log.inputInterface === options.interface ||
            log.outputInterface === options.interface
        );

    }

    if (
        options.severity !== undefined &&
        options.severity !== ""
    ) {

        result = result.filter(log =>
            log.severity === Number(options.severity)
        );

    }

    if (options.unit) {

        result = result.filter(log =>
            log.unit === options.unit
        );

    }

    if (options.rule) {

        result = result.filter(log =>
            log.rule === String(options.rule)
        );

    }

    if (options.protocol) {

        const protocol = String(
            options.protocol
        ).toLowerCase();

        result = result.filter(log =>
            log.protocol === protocol
        );

    }

    return result;
}

// ==================================================
// PUBLIC API
// ==================================================

async function getFirewallLogs(options = {}) {

    const logs = await readLogFiles(
        "firewall",
        options
    );

    return filterLogs(
        logs,
        options
    );

}

async function getSystemLogs(options = {}) {

    const logs = await readLogFiles(
        "system",
        options
    );

    return filterLogs(
        logs,
        options
    );

}

async function getOverviewLogs(options = {}) {

    const limit = normalizeLimit(
        options.limit
    );

    const [
        firewall,
        system
    ] = await Promise.all([

        getFirewallLogs({ limit }),

        getSystemLogs({ limit })

    ]);

    return [
        ...firewall,
        ...system
    ]
        .sort((a, b) =>
            new Date(b.time) - new Date(a.time)
        )
        .slice(0, limit);

}

// ==================================================
// START LOG SERVICE
// ==================================================

async function startLogService() {

    if (initialized && !stopping) {
        console.log("[LOG] Log service is already running.");
        return;
    }

    stopping = false;

    await initializeLogStorage();

    startCollector("firewall");

    startCollector("system");

    console.log("[LOG] Log service started.");

}

// ==================================================
// STOP LOG SERVICE
// ==================================================

async function stopLogService() {

    if (stopping) {
        return;
    }

    stopping = true;

    console.log("[LOG] Stopping log collectors...");

    // Cancel pending restart timers.
    for (const timer of Object.values(restartTimers)) {

        if (timer) {
            clearTimeout(timer);
        }

    }

    for (const type of Object.keys(restartTimers)) {
        restartTimers[type] = null;
    }

    // Stop child processes.
    const processes = Object.values(collectors)
        .filter(Boolean);

    for (const child of processes) {

        try {
            child.kill("SIGTERM");
        } catch (error) {
            console.error("[LOG] Failed to stop collector:", error);
        }

    }

    // Wait for all collectors to close.
    await Promise.all(
        processes.map(child => {

            if (child.exitCode !== null) {
                return Promise.resolve();
            }

            return new Promise(resolve => {

                child.once("close", resolve);

                // Prevent shutdown from hanging indefinitely.
                setTimeout(resolve, 5000);

            });

        })
    );

    // Wait for pending writes.
    await Promise.all(
        Object.values(writeQueues)
    );

    await cursorQueue;

    for (const type of Object.keys(collectors)) {
        collectors[type] = null;
    }

    console.log("[LOG] Log collectors stopped.");

}

// ==================================================
// EXPORTS
// ==================================================

module.exports = {
    startLogService,
    stopLogService,

    getFirewallLogs,
    getSystemLogs,
    getOverviewLogs
};