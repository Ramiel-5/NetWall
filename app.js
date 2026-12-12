// Definition
const express = require("express");
const app = express();
const PORT = 3000;

// Routers
const dashboardRouter = require("./routes/dashboard");
const routesRouter = require("./routes/routes");
const interfacesRouter = require("./routes/interfaces");
const firewallRouter = require("./routes/firewall");
const arpRouter = require("./routes/arp");
const interfaceConfigRoutes = require("./routes/interfaceConfig");
const natRouter = require("./routes/nat");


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
    ["/nat", natRouter]
];

for (const [route, handler] of routers) {

    app.use(route, handler);
}

// Start server
app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});