const fs = require("fs/promises");
const path = require("path");
const { spawn } = require("child_process");
const { randomUUID } = require("crypto");

// ==================================================
// CONFIGURATION
// ==================================================

const LOG_DIR = path.join(__dirname, "..", "data", "logs");

const FIREWALL_LOG_DIR = path.join(LOG_DIR, "firewall");
const SYSTEM_LOG_DIR = path.join(LOG_DIR, "system");

const CURSOR_FILE = path.join(LOG_DIR, "cursor.json");

const MAX_ENTRIES_PER_FILE = 1500;

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 2000;

const SOURCES = ["firewall", "system"];

const PRIORITY_NAMES = {
    0: "emergency",
    1: "alert",
    2: "critical",
    3: "error",
    4: "warning",
    5: "notice",
    6: "info",
    7: "debug"
};

const ACTION_ALIASES = {
    pass: ["pass", "accept"],
    accept: ["pass", "accept"],

    block: ["block", "drop"],
    drop: ["block", "drop"],

    reject: ["reject"]
};

// ==================================================
// STATE
// ==================================================

const collectors = {};
const collectorTimers = {};
const writeQueues = {};

let cursorData = {
    firewall: null,
    system: null
};

let cursorQueue = Promise.resolve();

let initialized = false;
let stopping = false;

// ==================================================
// STORAGE INITIALIZATION
// ==================================================

async function initializeLogStorage() {
    await fs.mkdir(FIREWALL_LOG_DIR, {
        recursive: true
    });

    await fs.mkdir(SYSTEM_LOG_DIR, {
        recursive: true
    });

    try {
        const content = await fs.readFile(
            CURSOR_FILE,
            "utf8"
        );

        const parsed = JSON.parse(content);

        cursorData.firewall = parsed.firewall || null;
        cursorData.system = parsed.system || null;

    } catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }

        await saveCursors();
    }

    initialized = true;
}

// ==================================================
// CURSOR STORAGE
// ==================================================

function saveCursors() {
    cursorQueue = cursorQueue.then(async () => {
        const tempFile =
            `${CURSOR_FILE}.${process.pid}.tmp`;

        await fs.writeFile(
            tempFile,
            JSON.stringify(cursorData, null, 4),
            "utf8"
        );

        await fs.rename(tempFile, CURSOR_FILE);
    });

    return cursorQueue;
}

// ==================================================
// LOG FILE HELPERS
// ==================================================

function getLogDirectory(type) {
    return type === "firewall"
        ? FIREWALL_LOG_DIR
        : SYSTEM_LOG_DIR;
}

function getLogFileName(sequence) {
    return `log-${String(sequence).padStart(6, "0")}.jsonl`;
}

async function getLogFiles(type) {
    const directory = getLogDirectory(type);

    const files = await fs.readdir(directory);

    return files
        .filter(file => /^log-\d+\.jsonl$/.test(file))
        .sort((a, b) => {
            const sequenceA = Number(
                a.match(/\d+/)[0]
            );

            const sequenceB = Number(
                b.match(/\d+/)[0]
            );

            return sequenceA - sequenceB;
        });
}

async function getCurrentLogFile(type) {
    const directory = getLogDirectory(type);

    const files = await getLogFiles(type);

    let sequence = 1;

    if (files.length) {
        const latestFile = files[files.length - 1];

        sequence = Number(
            latestFile.match(/\d+/)[0]
        );

        const latestPath = path.join(
            directory,
            latestFile
        );

        const content = await fs.readFile(
            latestPath,
            "utf8"
        );

        const entries = content
            .split("\n")
            .filter(Boolean);

        if (entries.length >= MAX_ENTRIES_PER_FILE) {
            sequence++;
        } else {
            return latestPath;
        }
    }

    return path.join(
        directory,
        getLogFileName(sequence)
    );
}

// ==================================================
// WRITE QUEUE
// ==================================================

function appendLog(type, entry) {
    if (!writeQueues[type]) {
        writeQueues[type] = Promise.resolve();
    }

    writeQueues[type] = writeQueues[type].then(async () => {
        const filePath = await getCurrentLogFile(type);

        await fs.appendFile(
            filePath,
            JSON.stringify(entry) + "\n",
            "utf8"
        );
    });

    return writeQueues[type];
}

// ==================================================
// TIMESTAMP
// ==================================================

function formatTimestamp(timestamp) {
    if (!timestamp) {
        return new Date().toISOString();
    }

    const microseconds = Number(timestamp);

    if (!Number.isFinite(microseconds)) {
        return new Date().toISOString();
    }

    return new Date(
        Math.floor(microseconds / 1000)
    ).toISOString();
}

// ==================================================
// NORMALIZATION
// ==================================================

function normalizePriority(priority) {
    const value = Number(priority);

    if (
        Number.isInteger(value) &&
        value >= 0 &&
        value <= 7
    ) {
        return value;
    }

    return 6;
}

function normalizeAction(action) {
    if (!action) return "";

    const value = String(action)
        .trim()
        .toLowerCase();

    if (
        value === "pass" ||
        value === "accept"
    ) {
        return "pass";
    }

    if (
        value === "block" ||
        value === "drop"
    ) {
        return "block";
    }

    if (value === "reject") {
        return "reject";
    }

    return value;
}

// ==================================================
// JOURNAL MESSAGE PARSER
// ==================================================

function parseKeyValueMessage(message) {
    const fields = {};

    const regex =
        /\b(IN|OUT|SRC|DST|PROTO|SPT|DPT|LEN|TTL|ACTION|RULE|IFACE|DIR)=("[^"]*"|\S+)/g;

    let match;

    while ((match = regex.exec(message)) !== null) {
        fields[match[1]] = match[2].replace(/^"|"$/g, "");
    }

    return fields;
}

// ==================================================
// FIREWALL LOG PARSER
// ==================================================

function parseFirewallEntry(entry) {
    const message = entry.MESSAGE || "";

    if (!message.includes("NETWALL:")) {
        return null;
    }

    const fields = parseKeyValueMessage(message);

    const action = normalizeAction(
        fields.ACTION || ""
    );

    const inputInterface = fields.IN || "";
    const outputInterface = fields.OUT || "";

    const interfaceName =
        fields.IFACE ||
        inputInterface ||
        outputInterface ||
        "";

    const direction = String(
        fields.DIR || ""
    ).toLowerCase();

    return {
        id: randomUUID(),

        time: formatTimestamp(
            entry.__REALTIME_TIMESTAMP
        ),

        type: "firewall",

        rule: fields.RULE || "",

        action,

        direction,

        interface: interfaceName,

        inputInterface,

        outputInterface,

        protocol: String(
            fields.PROTO || ""
        ).toLowerCase(),

        source: fields.SRC || "",

        sourcePort: fields.SPT || "",

        destination: fields.DST || "",

        destinationPort: fields.DPT || "",

        length: fields.LEN || "",

        ttl: fields.TTL || "",

        message
    };
}

// ==================================================
// SYSTEM LOG PARSER
// ==================================================

function parseSystemEntry(entry) {
    const priority = normalizePriority(
        entry.PRIORITY
    );

    return {
        id: randomUUID(),

        time: formatTimestamp(
            entry.__REALTIME_TIMESTAMP
        ),

        type: "system",

        severity: priority,

        severityName: PRIORITY_NAMES[priority],

        service:
            entry.SYSLOG_IDENTIFIER ||
            entry._COMM ||
            entry.UNIT ||
            "",

        process: entry._COMM || "",

        unit: entry.UNIT || "",

        message:
            entry.MESSAGE ||
            ""
    };
}

// ==================================================
// PROCESS JOURNAL ENTRY
// ==================================================

async function processJournalEntry(type, entry) {
    if (!entry || typeof entry !== "object") {
        return;
    }

    const cursor = entry.__CURSOR;

    let parsed = null;

    if (type === "firewall") {
        parsed = parseFirewallEntry(entry);
    }

    if (type === "system") {
        parsed = parseSystemEntry(entry);
    }

    if (parsed) {
        await appendLog(type, parsed);
    }

    if (cursor) {
        cursorData[type] = cursor;

        await saveCursors();
    }
}

// ==================================================
// COLLECTOR
// ==================================================

async function startCollector(type) {
    if (stopping || collectors[type]) {
        return;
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
            `--after-cursor=${cursorData[type]}`
        );
    } else {
        args.push("-n", "0");
    }

    console.log(
        `[LOG SERVICE] Starting ${type} collector`
    );

    const processHandle = spawn(
        "journalctl",
        args,
        {
            stdio: ["ignore", "pipe", "pipe"]
        }
    );

    collectors[type] = processHandle;

    let buffer = "";

    let processingQueue = Promise.resolve();

    processHandle.stdout.setEncoding("utf8");

    processHandle.stdout.on("data", chunk => {
        buffer += chunk;

        const lines = buffer.split("\n");

        buffer = lines.pop() || "";

        for (const line of lines) {
            if (!line.trim()) continue;

            processingQueue = processingQueue
                .then(async () => {
                    try {
                        const entry = JSON.parse(line);

                        await processJournalEntry(
                            type,
                            entry
                        );

                    } catch (error) {
                        console.error(
                            `[LOG SERVICE] ${type} parse error:`,
                            error
                        );
                    }
                })
                .catch(error => {
                    console.error(
                        `[LOG SERVICE] ${type} processing error:`,
                        error
                    );
                });
        }
    });

    processHandle.stderr.on("data", data => {
        console.error(
            `[LOG SERVICE] ${type}:`,
            data.toString().trim()
        );
    });

    processHandle.on("error", error => {
        console.error(
            `[LOG SERVICE] ${type} collector error:`,
            error
        );
    });

    processHandle.on("close", async () => {
        await processingQueue;

        if (collectors[type] === processHandle) {
            delete collectors[type];
        }

        if (!stopping) {
            scheduleCollectorRestart(type);
        }
    });
}

// ==================================================
// COLLECTOR RESTART
// ==================================================

function scheduleCollectorRestart(type) {
    if (stopping) return;

    if (collectorTimers[type]) {
        clearTimeout(collectorTimers[type]);
    }

    collectorTimers[type] = setTimeout(() => {
        delete collectorTimers[type];

        startCollector(type).catch(error => {
            console.error(
                `[LOG SERVICE] Cannot restart ${type} collector:`,
                error
            );
        });

    }, 3000);
}

// ==================================================
// READ LOG FILES
// ==================================================

async function readLogFiles(type) {
    const files = await getLogFiles(type);

    const directory = getLogDirectory(type);

    const logs = [];

    for (const file of files) {
        const filePath = path.join(
            directory,
            file
        );

        const content = await fs.readFile(
            filePath,
            "utf8"
        );

        const lines = content
            .split("\n")
            .filter(Boolean);

        for (const line of lines) {
            try {
                logs.push(JSON.parse(line));
            } catch (error) {
                console.error(
                    `[LOG SERVICE] Invalid log entry in ${file}:`,
                    error.message
                );
            }
        }
    }

    return logs;
}

// ==================================================
// FILTER HELPERS
// ==================================================

function matchesAction(log, selectedAction) {
    if (!selectedAction) {
        return true;
    }

    const action = normalizeAction(log.action);

    const selected = normalizeAction(selectedAction);

    const allowedActions =
        ACTION_ALIASES[selected] || [selected];

    return allowedActions.includes(action);
}

function matchesInterface(log, selectedInterface) {
    if (!selectedInterface) {
        return true;
    }

    const interfaceName = String(
        log.interface ||
        log.inputInterface ||
        log.outputInterface ||
        ""
    ).toLowerCase();

    const selected = String(
        selectedInterface
    ).toLowerCase();

    return interfaceName
        .split(",")
        .map(value => value.trim())
        .includes(selected);
}

function matchesSeverity(log, selectedSeverity) {
    if (!selectedSeverity) {
        return true;
    }

    const selected = String(
        selectedSeverity
    ).toLowerCase();

    const severityName = String(
        log.severityName ||
        PRIORITY_NAMES[log.severity] ||
        ""
    ).toLowerCase();

    const aliases = {
        emerg: "emergency",
        crit: "critical",
        err: "error",
        warn: "warning"
    };

    const normalizedSelected =
        aliases[selected] || selected;

    return severityName === normalizedSelected;
}

function matchesProtocol(log, selectedProtocol) {
    if (!selectedProtocol) {
        return true;
    }

    return String(
        log.protocol || ""
    ).toLowerCase() === String(
        selectedProtocol
    ).toLowerCase();
}

function matchesSearch(log, search) {
    if (!search) {
        return true;
    }

    const query = String(search).toLowerCase();

    return [
        log.message,
        log.action,
        log.interface,
        log.source,
        log.destination,
        log.protocol,
        log.rule,
        log.service,
        log.process,
        log.unit,
        log.severityName
    ].some(value => {
        return String(value || "")
            .toLowerCase()
            .includes(query);
    });
}

// ==================================================
// FILTER LOGS
// ==================================================

function filterLogs(logs, options = {}) {
    const {
        search,
        action,
        interface: interfaceName,
        severity,
        unit,
        rule,
        protocol
    } = options;

    return logs.filter(log => {

        if (!matchesSearch(log, search)) {
            return false;
        }

        if (!matchesAction(log, action)) {
            return false;
        }

        if (!matchesInterface(log, interfaceName)) {
            return false;
        }

        if (!matchesSeverity(log, severity)) {
            return false;
        }

        if (
            unit &&
            !String(log.unit || log.service || "")
                .toLowerCase()
                .includes(String(unit).toLowerCase())
        ) {
            return false;
        }

        if (
            rule &&
            !String(log.rule || "")
                .toLowerCase()
                .includes(String(rule).toLowerCase())
        ) {
            return false;
        }

        if (!matchesProtocol(log, protocol)) {
            return false;
        }

        return true;
    });
}

// ==================================================
// SORT LOGS
// ==================================================

function sortLogs(logs) {
    return logs.sort((a, b) => {
        return new Date(b.time).getTime() -
            new Date(a.time).getTime();
    });
}

// ==================================================
// PAGINATION
// ==================================================

function normalizeLimit(value) {
    const limit = Number(value);

    if (!Number.isInteger(limit) || limit <= 0) {
        return DEFAULT_LIMIT;
    }

    return Math.min(limit, MAX_LIMIT);
}

function normalizePage(value) {
    const page = Number(value);

    if (!Number.isInteger(page) || page <= 0) {
        return 1;
    }

    return page;
}

function paginateLogs(logs, options = {}) {
    const limit = normalizeLimit(options.limit);
    const requestedPage = normalizePage(options.page);

    const total = logs.length;

    const totalPages = Math.max(
        1,
        Math.ceil(total / limit)
    );

    const page = Math.min(
        requestedPage,
        totalPages
    );

    const start = (page - 1) * limit;

    return {
        logs: logs.slice(start, start + limit),
        page,
        limit,
        total,
        totalPages
    };
}

// ==================================================
// GET PAGINATED LOGS
// ==================================================

async function getPaginatedLogs(type, options = {}) {
    if (!initialized) {
        await initializeLogStorage();
    }

    const allLogs = await readLogFiles(type);

    const filteredLogs = filterLogs(
        allLogs,
        options
    );

    sortLogs(filteredLogs);

    return paginateLogs(
        filteredLogs,
        options
    );
}

// ==================================================
// PUBLIC API
// ==================================================

async function getFirewallLogs(options = {}) {
    return getPaginatedLogs(
        "firewall",
        options
    );
}

async function getSystemLogs(options = {}) {
    return getPaginatedLogs(
        "system",
        options
    );
}

async function getOverviewLogs(options = {}) {
    if (!initialized) {
        await initializeLogStorage();
    }

    const firewallLogs = await readLogFiles("firewall");

    const systemLogs = await readLogFiles("system");

    const allLogs = [
        ...firewallLogs,
        ...systemLogs
    ];

    const filteredLogs = filterLogs(
        allLogs,
        options
    );

    sortLogs(filteredLogs);

    return paginateLogs(
        filteredLogs,
        options
    );
}

// ==================================================
// START LOG SERVICE
// ==================================================

async function startLogService() {
    if (initialized && !stopping) {
        return;
    }

    stopping = false;

    await initializeLogStorage();

    for (const type of SOURCES) {
        await startCollector(type);
    }

    console.log("[LOG SERVICE] Started");
}

// ==================================================
// STOP LOG SERVICE
// ==================================================

async function stopLogService() {
    stopping = true;

    for (const type of SOURCES) {
        if (collectorTimers[type]) {
            clearTimeout(collectorTimers[type]);

            delete collectorTimers[type];
        }
    }

    const processes = Object.values(collectors);

    for (const processHandle of processes) {
        try {
            processHandle.kill("SIGTERM");
        } catch (error) {
            console.error(
                "[LOG SERVICE] Collector stop error:",
                error
            );
        }
    }

    await Promise.all(
        Object.values(writeQueues)
    );

    await cursorQueue;

    console.log("[LOG SERVICE] Stopped");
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