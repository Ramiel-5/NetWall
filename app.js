// ==========================================
// DEFINITION
// ==========================================

require("dotenv").config();

const express = require("express");
const app = express();

const PORT = 80;

// ==========================================
// DEPENDENCIES
// ==========================================

const path = require("path");

// ==========================================
// ROUTERS
// ==========================================

const dashboardRouter = require("./routes/dashboard");
const routesRouter = require("./routes/routes");
const interfacesRouter = require("./routes/interfaces");
const firewallRouter = require("./routes/firewall");
const arpRouter = require("./routes/arp");
const natRouter = require("./routes/nat");
const packetCaptureRouter = require("./routes/packetCapture");

// ==========================================
// EXPRESS CONFIGURATION
// ==========================================

app.set("view engine", "ejs");

app.set(
    "views",
    path.join(__dirname, "views")
);

app.use(express.json());

app.use(
    express.urlencoded({
        extended: false
    })
);

app.use(
    express.static(
        path.join(__dirname, "src")
    )
);

// ==========================================
// ROUTES
// ==========================================

const routers = [
    ["/", dashboardRouter],
    ["/routes", routesRouter],
    ["/interfaces", interfacesRouter],
    ["/firewall", firewallRouter],
    ["/arp", arpRouter],
    ["/nat", natRouter],
    ["/packet-capture", packetCaptureRouter]
];

for (const [route, router] of routers) {

    console.log(`Registering route: ${route}`);

    if (typeof router !== "function") {
        throw new Error(
            `Invalid router at ${route}: ${typeof router}`
        );
    }

    app.use(route, router);
}

// ==========================================
// START SERVER
// ==========================================

function startServer() {

    app.listen(PORT, "0.0.0.0", () => {

        console.log(
            `NetWall running at http://0.0.0.0:${PORT}`
        );

        console.log(
            "Automatic NAT initialization is disabled."
        );

    });

}

startServer();