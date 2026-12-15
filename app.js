// Definition
const express = require("express");
const app = express();
const PORT = 80;

// Services
const {
    applyOutboundNAT
} = require("./services/natApplyService");

const {
    readNatConfig
} = require("./services/natService");

const {
    readAssignments
} = require("./services/interfaceService");

const os = require("os");
const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

// Routers
const dashboardRouter = require("./routes/dashboard");
const routesRouter = require("./routes/routes");
const interfacesRouter = require("./routes/interfaces");
const firewallRouter = require("./routes/firewall");
const arpRouter = require("./routes/arp");
const interfaceConfigRoutes = require("./routes/interfaceConfig");
const natRouter = require("./routes/nat");
const loginRouter =require("./routes/login");
// Configuration
app.set("view engine", "ejs");
app.set("views", "./views");

app.use(express.json());
app.use(express.static("src"));
app.use(express.urlencoded({ extended: false }));

// Router registration
const routers = [
    ["/", dashboardRouter],
    ["/routes", routesRouter],
    ["/interfaces", interfacesRouter],
    ["/firewall", firewallRouter],
    ["/interface-config", interfaceConfigRoutes],
    ["/arp", arpRouter],
    ["/nat", natRouter],
    ["/login",loginRouter]
];

for (const [route, handler] of routers) {
    app.use(route, handler);
}

// ------------------------------------------
// NETWORK CHECK
// ------------------------------------------

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function isNetworkReady() {
    const assignments = await readAssignments();

    const interfaces = assignments.interfaces || [];

    const internalInterfaces = interfaces.filter(
        item =>
            ["LAN", "OPT"].includes(item.role) &&
            item.nic
    );

    if (internalInterfaces.length === 0) {
        return false;
    }

    for (const item of internalInterfaces) {
        try {
            const { stdout } = await execFileAsync(
                "ip",
                ["-j", "-4", "address", "show", "dev", item.nic]
            );

            const result = JSON.parse(stdout);

            const hasIPv4 = result.some(iface =>
                (iface.addr_info || []).some(address =>
                    address.family === "inet" &&
                    address.scope === "global" &&
                    address.local &&
                    !address.local.startsWith("169.254.")
                )
            );

            if (!hasIPv4) {
                return false;
            }
        } catch {
            return false;
        }
    }

    return true;
}

// ------------------------------------------
// APPLY NAT ON STARTUP
// ------------------------------------------

async function initializeNAT() {
    try {
        const config = await readNatConfig();
        const mode = config.outbound.mode;

        if (mode === "disabled") {
            console.log("Outbound NAT is disabled.");
            return;
        }

        console.log(`Outbound NAT mode: ${mode}`);
        console.log("Waiting for network interfaces...");

        let ready = false;

        for (let attempt = 1; attempt <= 30; attempt++) {
            ready = await isNetworkReady();

            if (ready) {
                break;
            }

            console.log(
                `Network not ready. Retry ${attempt}/30...`
            );

            await sleep(2000);
        }

        if (!ready) {
            console.error(
                "Network interfaces are not ready. NAT was not applied."
            );
            return;
        }

        console.log("Network is ready. Applying Outbound NAT...");

        await applyOutboundNAT();

        console.log("Outbound NAT applied successfully.");

    } catch (error) {
        console.error(
            "Unable to initialize Outbound NAT:",
            error.message
        );
    }
}

// ------------------------------------------
// START SERVER
// ------------------------------------------

async function startServer() {
    await initializeNAT();

    app.listen(PORT, () => {
        console.log(`Server running at http://localhost:${PORT}`);
    });
}

startServer();