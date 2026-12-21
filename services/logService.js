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

const collectors = {};
const writeQueues = {};

let cursorData = {
    firewall: null,
    system: null
};

// ==================================================
// INITIALIZATION
// ==================================================

async function initializeLogStorage() {
    await fs.mkdir(FIREWALL_DIR, { recursive: true });
    await fs.mkdir(SYSTEM_DIR, { recursive: true });

    try {
        const content = await fs.readFile(CURSOR_FILE, "utf8");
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
}

async function saveCursors() {
    const tempFile = `${CURSOR_FILE}.${randomUUID()}.tmp`;

    await fs.writeFile(
        tempFile,
        JSON.stringify(cursorData, null, 4),
        { mode: 0o600 }
    );

    await fs.rename(tempFile, CURSOR_FILE);
}

// ==================================================
// FILE MANAGEMENT
// ==================================================

async function getCurrentLogFile(type) {
    const source = SOURCES[type];

    const files = await fs.readdir(source.directory);

    const logFiles = files
        .filter(file =>
            new RegExp(`^${source.prefix}-\\d{6}\\.log$`).test(file)
        )
        .sort();

    if (!logFiles.length) {
        return {
            file: `${source.prefix}-000001.log`,
            count: 0
        };
    }

    const latest = logFiles[logFiles.length - 1];
    const filePath = path.join(source.directory, latest);

    const content = await fs.readFile(filePath, "utf8");

    const count = content
        .split("\n")
        .filter(Boolean).length;

    if (count >= MAX_ENTRIES_PER_FILE) {
        const number = Number(
            latest.match(/-(\d+)\.log$/)[1]
        ) + 1;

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

    const previous = writeQueues[type] || Promise.resolve();

    const result = previous.then(operation);

    writeQueues[type] = result.catch(error => {
        console.error(`[LOG] ${type} write error:`, error);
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

    return new Date(value / 1000).toISOString();
}

function normalizePriority(value) {
    const priority = Number(value);

    return Number.isInteger(priority) &&
        priority >= 0 &&
        priority <= 7
        ? priority
        : 6;
}

function parseKeyValueMessage(message) {
    const fields = {};

    const regex =
        /\b(IN|OUT|SRC|DST|PROTO|SPT|DPT|LEN|TTL|ACTION|RULE|IFACE)=("[^"]*"|\S+)/g;

    for (const match of message.matchAll(regex)) {
        fields[match[1]] = match[2].replace(/^"|"$/g, "");
    }

    return fields;
}

function parseFirewallEntry(entry) {
    const message = String(entry.MESSAGE || "");

    if (!message.includes("NETWALL:")) {
        return null;
    }

    const fields = parseKeyValueMessage(message);

    return {
        id: randomUUID(),
        time: formatTimestamp(entry.__REALTIME_TIMESTAMP),
        type: "firewall",
        action: (fields.ACTION || "unknown").toLowerCase(),
        interface: fields.IFACE || fields.IN || fields.OUT || null,
        inputInterface: fields.IN || null,
        outputInterface: fields.OUT || null,
        protocol: fields.PROTO || "unknown",
        source: fields.SRC || null,
        sourcePort: fields.SPT || null,
        destination: fields.DST || null,
        destinationPort: fields.DPT || null,
        rule: fields.RULE || null,
        message
    };
}

function parseSystemEntry(entry) {
    return {
        id: randomUUID(),
        time: formatTimestamp(entry.__REALTIME_TIMESTAMP),
        type: "system",
        severity: normalizePriority(entry.PRIORITY),
        service:
            entry.SYSLOG_IDENTIFIER ||
            entry._SYSTEMD_UNIT ||
            entry._COMM ||
            "system",
        process: entry._COMM || null,
        unit: entry._SYSTEMD_UNIT || null,
        message: String(entry.MESSAGE || "")
    };
}

// ==================================================
// JOURNAL COLLECTOR
// ==================================================

function startCollector(type) {
    if (collectors[type]) {
        return;
    }

    const args = [
        "--no-pager",
        "--follow",
        "--output=json"
    ];

    if (type === "firewall") {
        args.push("--kernel");
    }

    if (cursorData[type]) {
        args.push("--after-cursor", cursorData[type]);
    } else {
        // First startup: collect existing journal entries.
        args.push("-n", "all");
    }

    const process = spawn("journalctl", args, {
        stdio: ["ignore", "pipe", "pipe"]
    });

    collectors[type] = process;

    let buffer = "";

    process.stdout.setEncoding("utf8");

    process.stdout.on("data", async chunk => {
        buffer += chunk;

        const lines = buffer.split("\n");
        buffer = lines.pop();

        for (const line of lines) {
            if (!line.trim()) continue;

            let entry;

            try {
                entry = JSON.parse(line);
            } catch {
                continue;
            }

            const cursor = entry.__CURSOR;

            try {
                if (type === "firewall") {
                    const parsed = parseFirewallEntry(entry);

                    if (!parsed) {
                        continue;
                    }

                    await appendLog("firewall", parsed);
                } else {
                    const parsed = parseSystemEntry(entry);

                    await appendLog("system", parsed);
                }

                if (cursor) {
                    cursorData[type] = cursor;
                    await saveCursors();
                }
            } catch (error) {
                console.error(
                    `[LOG] Collector ${type}:`,
                    error
                );
            }
        }
    });

    process.stderr.on("data", data => {
        console.error(
            `[LOG] journalctl ${type}:`,
            data.toString()
        );
    });

    process.on("close", () => {
        collectors[type] = null;

        console.error(
            `[LOG] ${type} collector stopped. Restarting...`
        );

        setTimeout(() => {
            startCollector(type);
        }, 3000);
    });

    process.on("error", error => {
        console.error(
            `[LOG] ${type} collector error:`,
            error
        );
    });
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

    const limit = normalizeLimit(options.limit);

    const files = await fs.readdir(source.directory);

    const logFiles = files
        .filter(file =>
            new RegExp(`^${source.prefix}-\\d{6}\\.log$`).test(file)
        )
        .sort()
        .reverse();

    const logs = [];

    for (const file of logFiles) {
        if (logs.length >= limit) break;

        const filePath = path.join(source.directory, file);

        const content = await fs.readFile(filePath, "utf8");

        const entries = content
            .split("\n")
            .filter(Boolean)
            .reverse();

        for (const line of entries) {
            if (logs.length >= limit) break;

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
        const search = String(options.search).toLowerCase();

        result = result.filter(log =>
            JSON.stringify(log).toLowerCase().includes(search)
        );
    }

    if (options.action) {
        result = result.filter(log =>
            log.action === String(options.action).toLowerCase()
        );
    }

    if (options.interface) {
        result = result.filter(log =>
            log.interface === options.interface
        );
    }

    if (options.severity !== undefined && options.severity !== "") {
        result = result.filter(log =>
            log.severity === Number(options.severity)
        );
    }

    if (options.unit) {
        result = result.filter(log =>
            log.unit === options.unit
        );
    }

    return result;
}

// ==================================================
// PUBLIC API
// ==================================================

async function getFirewallLogs(options = {}) {
    const logs = await readLogFiles("firewall", options);

    return filterLogs(logs, options);
}

async function getSystemLogs(options = {}) {
    const logs = await readLogFiles("system", options);

    return filterLogs(logs, options);
}

async function getOverviewLogs(options = {}) {
    const limit = normalizeLimit(options.limit);

    const [firewall, system] = await Promise.all([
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
// START / STOP
// ==================================================

async function startLogService() {
    await initializeLogStorage();

    startCollector("firewall");
    startCollector("system");

    console.log("[LOG] Log service started.");
}

function stopLogService() {
    for (const process of Object.values(collectors)) {
        if (process) {
            process.kill("SIGTERM");
        }
    }
}

module.exports = {
    startLogService,
    stopLogService,
    getFirewallLogs,
    getSystemLogs,
    getOverviewLogs
};