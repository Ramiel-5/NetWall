const { execFile } = require("child_process");
const { promisify } = require("util");
const crypto = require("crypto");

const execFileAsync = promisify(execFile);

function parseConntrackLine(line) {
    const tokens = line.trim().split(/\s+/);
    if (tokens.length < 4) return null;

    const family = tokens[0];
    const protocolToken = tokens[2];
    const protocolName = ({ "6": "tcp", "17": "udp", "1": "icmp", "58": "icmpv6" })[protocolToken] || protocolToken;
    const pairs = [];
    for (const token of tokens) {
        const match = token.match(/^([a-zA-Z0-9_]+)=(.*)$/);
        if (match) pairs.push([match[1], match[2]]);
    }
    const first = {};
    const second = {};
    for (const [key, value] of pairs) {
        if (first[key] === undefined) first[key] = value;
        else second[key] = value;
    }

    if (!first.src || !first.dst) return null;
    const tuple = [
        family, protocolName, first.src, first.sport || "",
        first.dst, first.dport || "", second.src || "", second.dst || ""
    ].join("|");

    const stateToken = tokens.find(token =>
        /^(ESTABLISHED|SYN_SENT|SYN_RECV|TIME_WAIT|CLOSE|FIN_WAIT|CLOSE_WAIT|LAST_ACK|LISTEN)$/.test(token)
    );

    return {
        id: crypto.createHash("sha256").update(tuple).digest("hex").slice(0, 20),
        family,
        protocol: protocolName,
        source: first.src,
        sourcePort: first.sport || "",
        destination: first.dst,
        destinationPort: first.dport || "",
        state: stateToken || (tokens.includes("[ASSURED]") ? "ASSURED" : tokens.includes("[UNREPLIED]") ? "UNREPLIED" : "TRACKED")
    };
}

async function listStates(filters = {}) {
    let output;
    try {
        ({ stdout: output } = await execFileAsync("conntrack", ["-L", "-o", "extended"], {
            maxBuffer: 10 * 1024 * 1024
        }));
    } catch (error) {
        if (error.code === "ENOENT") throw new Error("conntrack-tools is not installed");
        if (error.code === 1 && error.stdout) output = error.stdout;
        else throw new Error(error.stderr || error.message);
    }

    const states = output.split(/\r?\n/).map(parseConntrackLine).filter(Boolean);
    const protocol = String(filters.protocol || "").toLowerCase();
    const query = String(filters.search || "").toLowerCase();

    return states.filter(state => {
        if (protocol && state.protocol !== protocol) return false;
        if (query && ![
            state.source, state.destination, state.sourcePort,
            state.destinationPort, state.protocol, state.state
        ].join(" ").toLowerCase().includes(query)) return false;
        return true;
    });
}

async function killState(id) {
    const states = await listStates();
    const state = states.find(item => item.id === id);
    if (!state) throw new Error("Connection state not found");

    const family = state.family === "ipv6" ? "ipv6" : "ipv4";
    const args = ["-D", "-f", family, "-p", state.protocol === "icmpv6" ? "icmpv6" : state.protocol];

    if (state.source) args.push("-s", state.source);
    if (state.sourcePort && ["tcp", "udp"].includes(state.protocol)) args.push("--sport", state.sourcePort);
    if (state.destination) args.push("-d", state.destination);
    if (state.destinationPort && ["tcp", "udp"].includes(state.protocol)) args.push("--dport", state.destinationPort);

    try {
        await execFileAsync("conntrack", args);
        return { success: true, message: "Connection state terminated" };
    } catch (error) {
        throw new Error(error.stderr || error.message || "Unable to terminate connection state");
    }
}

module.exports = { listStates, killState, parseConntrackLine };
