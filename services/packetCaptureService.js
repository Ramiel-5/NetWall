"use strict";

const os = require("os");
const net = require("net");
const fs = require("fs/promises");
const path = require("path");
const { spawn } = require("child_process");
const { randomUUID } = require("crypto");

const CAPTURE_DIR = path.join(__dirname, "..", "captures");

const ALLOWED_PROTOCOLS = [
    "any",
    "tcp",
    "udp",
    "icmp",
    "icmp6"
];

const ALLOWED_FAMILIES = [
    "any",
    "ipv4",
    "ipv6"
];

const MAX_PACKET_COUNT = 1000000;
const MAX_SNAP_LENGTH = 65535;

let activeCapture = null;
let lastCapture = null;

function getAvailableInterfaces() {
    const interfaces = os.networkInterfaces();

    return Object.keys(interfaces)
        .filter(name => name !== "lo")
        .filter(name => /^[a-zA-Z0-9_.:-]{1,15}$/.test(name))
        .map(name => ({
            name,
            addresses: (interfaces[name] || [])
                .map(item => item.address)
        }));
}

function validateCaptureOptions(options = {}) {
    const {
        interface: interfaceName,
        family = "any",
        protocol = "any",
        host = "",
        port = "",
        packetCount = 1000,
        snapLength = 65535
    } = options;

    if (
        typeof interfaceName !== "string" ||
        !/^[a-zA-Z0-9_.:-]{1,15}$/.test(interfaceName)
    ) {
        throw new Error("Invalid network interface.");
    }

    const available = getAvailableInterfaces();

    if (!available.some(item => item.name === interfaceName)) {
        throw new Error("Selected interface does not exist.");
    }

    if (!ALLOWED_FAMILIES.includes(family)) {
        throw new Error("Invalid address family.");
    }

    if (!ALLOWED_PROTOCOLS.includes(protocol)) {
        throw new Error("Invalid protocol.");
    }

    if (host && net.isIP(host) === 0) {
        throw new Error("Invalid IP address.");
    }

    let validatedPort = null;

    if (port !== "" && port !== null && port !== undefined) {
        validatedPort = Number(port);

        if (
            !Number.isInteger(validatedPort) ||
            validatedPort < 1 ||
            validatedPort > 65535
        ) {
            throw new Error("Port must be between 1 and 65535.");
        }
    }

    const validatedPacketCount = Number(packetCount);
    const validatedSnapLength = Number(snapLength);

    if (
        !Number.isInteger(validatedPacketCount) ||
        validatedPacketCount < 1 ||
        validatedPacketCount > MAX_PACKET_COUNT
    ) {
        throw new Error("Packet count is out of range.");
    }

    if (
        !Number.isInteger(validatedSnapLength) ||
        validatedSnapLength < 64 ||
        validatedSnapLength > MAX_SNAP_LENGTH
    ) {
        throw new Error("Invalid packet length.");
    }

    if (family === "ipv4" && host && net.isIP(host) !== 4) {
        throw new Error("Host must be an IPv4 address.");
    }

    if (family === "ipv6" && host && net.isIP(host) !== 6) {
        throw new Error("Host must be an IPv6 address.");
    }

    return {
        interfaceName,
        family,
        protocol,
        host,
        port: validatedPort,
        packetCount: validatedPacketCount,
        snapLength: validatedSnapLength
    };
}

function buildCaptureFilter(options) {
    const filters = [];

    if (options.family === "ipv4") {
        filters.push("ip");
    } else if (options.family === "ipv6") {
        filters.push("ip6");
    }

    if (options.protocol !== "any") {
        filters.push(options.protocol);
    }

    if (options.host) {
        filters.push(`host ${options.host}`);
    }

    if (options.port) {
        filters.push(`port ${options.port}`);
    }

    return filters.join(" and ");
}

async function startCapture(options = {}) {
    lastCapture = null;
    if (activeCapture) {
        throw new Error("A packet capture session is already running.");
    }

    const config = validateCaptureOptions(options);

    await fs.mkdir(CAPTURE_DIR, {
        recursive: true,
        mode: 0o700
    });

    const id = randomUUID();
    const fileName = `${id}.pcap`;
    const filePath = path.join(CAPTURE_DIR, fileName);

    const args = [
        "-i", config.interfaceName,
        "-nn",
        "-U",
        "-s", String(config.snapLength),
        "-c", String(config.packetCount),
        "-w", filePath
    ];

    const filter = buildCaptureFilter(config);

    if (filter) {
        args.push(filter);
    }

    const process = spawn("tcpdump", args, {
        stdio: ["ignore", "ignore", "pipe"]
    });

    const capture = {
        id,
        fileName,
        filePath,
        interface: config.interfaceName,
        startedAt: new Date().toISOString(),
        process,
        stderr: "",
        stopped: false,
        packetCount: 0,
        error: null
    };

    activeCapture = capture;

    process.stderr.setEncoding("utf8");

    process.stderr.on("data", data => {
        capture.stderr += data;

        const match = capture.stderr.match(/(\d+)\s+packets captured/);

        if (match) {
            capture.packetCount = Number(match[1]);
        }
    });

    process.on("error", error => {
        capture.error = error.message;

        if (activeCapture?.id === id) {
            activeCapture = null;
        }
    });

    process.on("close", (code, signal) => {
        capture.stopped = true;
        capture.exitCode = code;
        capture.signal = signal;
        lastCapture = capture;

        const match = capture.stderr.match(/(\d+)\s+packets captured/);

        if (match) {
            capture.packetCount = Number(match[1]);
        }

        if (activeCapture?.id === id) {
            activeCapture = null;
        }
    });

    // Give tcpdump a moment to report startup errors.
    await new Promise(resolve => setTimeout(resolve, 300));

    if (capture.error) {
        throw new Error(`Unable to start tcpdump: ${capture.error}`);
    }

    if (capture.stopped && capture.exitCode !== 0) {
        throw new Error(
            capture.stderr.trim() || "tcpdump failed to start."
        );
    }

    return {
        id,
        interface: config.interfaceName,
        startedAt: capture.startedAt,
        status: "running"
    };
}

async function stopCapture() {
    const capture = activeCapture;

    if (!capture) {
        throw new Error("No active packet capture session.");
    }

    if (!capture.stopped) {
        capture.process.kill("SIGINT");

        await new Promise(resolve => {
            const timeout = setTimeout(() => {
                if (!capture.stopped) {
                    capture.process.kill("SIGKILL");
                }
                resolve();
            }, 5000);

            capture.process.once("close", () => {
                clearTimeout(timeout);
                resolve();
            });
        });
    }

    const match = capture.stderr.match(/(\d+)\s+packets captured/);

    if (match) {
        capture.packetCount = Number(match[1]);
    }

    let fileSize = 0;

    try {
        const stat = await fs.stat(capture.filePath);
        fileSize = stat.size;
    } catch {
        // The capture may have failed before creating the file.
    }

    return {
        id: capture.id,
        interface: capture.interface,
        stopped: true,
        packetCount: capture.packetCount,
        fileName: capture.fileName,
        fileSize,
        error: capture.error
    };
}

async function getCaptureStatus() {
    const capture = activeCapture || lastCapture;

    if (!capture) {
        return {
            running: false
        };
    }

    let fileSize = 0;

    try {
        const stat = await fs.stat(capture.filePath);
        fileSize = stat.size;
    } catch {
        // File may not exist yet.
    }

    return {
        running: !capture.stopped,
        id: capture.id,
        interface: capture.interface,
        startedAt: capture.startedAt,
        fileSize,
        packetCount: capture.packetCount
    };
}

async function getCaptureFile(id) {
    if (
        typeof id !== "string" ||
        !/^[0-9a-f-]{36}$/i.test(id)
    ) {
        throw new Error("Invalid capture ID.");
    }

    const filePath = path.join(CAPTURE_DIR, `${id}.pcap`);

    try {
        const stat = await fs.stat(filePath);

        if (!stat.isFile()) {
            throw new Error("Capture file not found.");
        }

        return {
            filePath,
            fileName: `${id}.pcap`
        };
    } catch {
        throw new Error("Capture file not found.");
    }
}

module.exports = {
    getAvailableInterfaces,
    startCapture,
    stopCapture,
    getCaptureStatus,
    getCaptureFile
};