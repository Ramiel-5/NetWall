document.addEventListener("DOMContentLoaded", () => {

    // ==================================================
    // DOM ELEMENTS
    // ==================================================

    const elements = {
        tabs: document.getElementById("firewall-tabs"),
        tableBody: document.getElementById("firewall-rules-body"),
        modal: document.getElementById("rule-modal"),
        form: document.getElementById("rule-form"),

        addButton: document.getElementById("add-rule-button"),
        applyButton: document.getElementById("apply-button"),
        refreshButton: document.getElementById("refresh-button"),

        status: document.getElementById("firewall-status"),
        title: document.getElementById("active-tab-title"),
        description: document.getElementById("active-tab-description"),

        floatingOptions: document.getElementById("floating-options")
    };

    const requiredElements = [
        "tabs",
        "tableBody",
        "modal",
        "form",
        "addButton",
        "applyButton",
        "refreshButton",
        "status",
        "title",
        "description",
        "floatingOptions"
    ];

    for (const key of requiredElements) {
        if (!elements[key]) {
            console.error(`[NetWall] Missing DOM element: ${key}`);
            return;
        }
    }

    const {
        tabs,
        tableBody,
        modal,
        form,
        addButton,
        applyButton,
        refreshButton,
        status,
        title,
        description,
        floatingOptions
    } = elements;


    // ==================================================
    // STATE
    // ==================================================

    let activeTab = "floating";

    let firewallData = {
        interfaces: [],
        floating: [],
        rules: {}
    };

    let refreshTimer = null;
    let saving = false;


    // ==================================================
    // HELPERS
    // ==================================================

    function escapeHtml(value) {
        return String(value ?? "").replace(/[&<>"']/g, char => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        })[char]);
    }

    function generateId() {
        if (window.crypto && typeof window.crypto.randomUUID === "function") {
            return window.crypto.randomUUID();
        }

        return "rule-" +
            Date.now().toString(36) +
            "-" +
            Math.random().toString(36).slice(2, 12);
    }

    function setStatus(message, type = "") {
        status.textContent = message;
        status.className = `status ${type}`;
    }

    function currentRules() {
        if (activeTab === "floating") {
            return firewallData.floating;
        }

        return firewallData.rules[activeTab] || [];
    }

    function formatBytes(bytes) {
        const value = Number(bytes || 0);

        if (value < 1024) return `${value} B`;
        if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
        if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;

        return `${(value / 1024 ** 3).toFixed(2)} GB`;
    }

    function formatNumber(value) {
        return Number(value || 0).toLocaleString();
    }

    function actionLabel(action) {
        return ({
            pass: "Pass",
            block: "Block",
            reject: "Reject"
        })[action] || action;
    }

    function addressLabel(address) {
        if (!address || address.type === "any") {
            return "Any";
        }

        if (address.type === "range") {
            return `${address.start} - ${address.end}`;
        }

        return address.address || "Any";
    }


    // ==================================================
    // API
    // ==================================================

    async function request(url, options = {}) {
        const response = await fetch(url, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...(options.headers || {})
            }
        });

        let result;

        try {
            result = await response.json();
        } catch {
            throw new Error("Invalid server response.");
        }

        if (!response.ok || result.success === false) {
            throw new Error(
                result.message || `Request failed (${response.status}).`
            );
        }

        return result;
    }


    // ==================================================
    // LOAD FIREWALL DATA
    // ==================================================

    async function loadFirewallData() {
        if (saving || !modal.classList.contains("hidden")) {
            return;
        }

        try {
            const result = await request("/firewall/api");

            if (!result.data) {
                throw new Error("Firewall data is missing.");
            }

            firewallData = result.data;

            if (!Array.isArray(firewallData.floating)) {
                firewallData.floating = [];
            }

            if (!firewallData.rules || typeof firewallData.rules !== "object") {
                firewallData.rules = {};
            }

            renderRules();

            setStatus("Firewall configuration loaded.", "success");

        } catch (error) {
            console.error("[NetWall] Load failed:", error);

            setStatus(error.message, "error");

            tableBody.innerHTML = `
                <tr>
                    <td colspan="10" class="table-empty">
                        Unable to load firewall rules.
                    </td>
                </tr>
            `;
        }
    }


    // ==================================================
    // SAVE RULES
    // ==================================================

    async function saveCurrentRules() {
        if (saving) return false;

        saving = true;

        addButton.disabled = true;

        try {
            const result = await request(
                `/firewall/api/${encodeURIComponent(activeTab)}`,
                {
                    method: "PUT",
                    body: JSON.stringify({
                        rules: currentRules()
                    })
                }
            );

            if (!Array.isArray(result.rules)) {
                throw new Error("Server returned invalid rules.");
            }

            if (activeTab === "floating") {
                firewallData.floating = result.rules;
            } else {
                firewallData.rules[activeTab] = result.rules;
            }

            renderRules();

            setStatus(
                "Rules saved. Click Apply Changes to activate them.",
                "success"
            );

            return true;

        } catch (error) {
            console.error("[NetWall] Save failed:", error);

            setStatus(error.message, "error");

            return false;

        } finally {
            saving = false;
            addButton.disabled = false;
        }
    }


    // ==================================================
    // APPLY FIREWALL
    // ==================================================

    async function applyFirewallRules() {
        if (!confirm("Apply the current firewall rules to nftables?")) {
            return;
        }

        applyButton.disabled = true;

        setStatus("Applying firewall rules...");

        try {
            const result = await request("/firewall/api/apply", {
                method: "POST",
                body: JSON.stringify({})
            });

            setStatus(
                result.message || "Firewall rules applied successfully.",
                "success"
            );

            await loadFirewallData();

        } catch (error) {
            console.error("[NetWall] Apply failed:", error);

            setStatus(error.message, "error");

        } finally {
            applyButton.disabled = false;
        }
    }


    // ==================================================
    // TABS
    // ==================================================

    function updateTabTitle() {
        if (activeTab === "floating") {
            title.textContent = "Floating Rules";

            description.textContent =
                "Rules that can match traffic on multiple interfaces.";

        } else {
            title.textContent = `${activeTab} Rules`;

            description.textContent =
                `Inbound firewall rules for ${activeTab}.`;
        }
    }

    function switchTab(tab) {
        activeTab = tab;

        tabs.querySelectorAll(".firewall-tab").forEach(button => {
            button.classList.toggle(
                "active",
                button.dataset.tab === tab
            );
        });

        updateTabTitle();
        renderRules();
    }


    // ==================================================
    // RENDER RULES
    // ==================================================

    function renderRules() {
        const rules = currentRules();

        if (!rules.length) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="10" class="table-empty">
                        No firewall rules configured.
                    </td>
                </tr>
            `;

            return;
        }

        tableBody.innerHTML = rules.map(rule => `
            <tr class="${rule.enabled === false ? "rule-disabled" : ""}">

                <td>
                    <span class="rule-action rule-${escapeHtml(rule.action)}">
                        ${escapeHtml(actionLabel(rule.action))}
                    </span>
                </td>

                <td>
                    ${escapeHtml((rule.protocol || "any").toUpperCase())}
                </td>

                <td>
                    ${escapeHtml(addressLabel(rule.source))}
                </td>

                <td>
                    ${escapeHtml(rule.sourcePort || "Any")}
                </td>

                <td>
                    ${escapeHtml(addressLabel(rule.destination))}
                </td>

                <td>
                    ${escapeHtml(rule.destinationPort || "Any")}
                </td>

                <td>${formatNumber(rule.packets)}</td>

                <td>${formatBytes(rule.bytes)}</td>

                <td class="rule-description">
                    ${escapeHtml(rule.description || "-")}

                    ${rule.log
                        ? '<span class="rule-log-badge">LOG</span>'
                        : ""}

                    ${rule.enabled === false
                        ? '<span class="rule-disabled-badge">DISABLED</span>'
                        : ""}
                </td>

                <td>
                    <div class="rule-actions">

                        <button
                            type="button"
                            class="rule-edit-button"
                            data-action="edit"
                            data-id="${escapeHtml(rule.id)}">
                            Edit
                        </button>

                        <button
                            type="button"
                            class="rule-delete-button"
                            data-action="delete"
                            data-id="${escapeHtml(rule.id)}">
                            Delete
                        </button>

                    </div>
                </td>

            </tr>
        `).join("");
    }


    // ==================================================
    // ADDRESS INPUTS
    // ==================================================

    function getAddressInput(prefix) {
        const type = document.getElementById(`${prefix}-type`).value;

        if (type === "any") {
            return { type: "any" };
        }

        if (type === "range") {
            return {
                type,
                start: document.getElementById(`${prefix}-start`).value.trim(),
                end: document.getElementById(`${prefix}-end`).value.trim()
            };
        }

        return {
            type,
            address: document.getElementById(`${prefix}-address`).value.trim()
        };
    }

    function setAddressInput(prefix, value = {}) {
        const type = value.type || "any";

        document.getElementById(`${prefix}-type`).value = type;

        document.getElementById(`${prefix}-address`).value =
            value.address || "";

        document.getElementById(`${prefix}-start`).value =
            value.start || "";

        document.getElementById(`${prefix}-end`).value =
            value.end || "";

        updateAddressFields(prefix);
    }

    function updateAddressFields(prefix) {
        const type = document.getElementById(`${prefix}-type`).value;

        const addressField =
            document.getElementById(`${prefix}-address-field`);

        const startField =
            document.getElementById(`${prefix}-start-field`);

        const endField =
            document.getElementById(`${prefix}-end-field`);

        addressField.classList.toggle(
            "hidden",
            type === "any" || type === "range"
        );

        startField.classList.toggle("hidden", type !== "range");
        endField.classList.toggle("hidden", type !== "range");
    }


    // ==================================================
    // PROTOCOL INPUTS
    // ==================================================

    function updateProtocolFields() {
        const protocol =
            document.getElementById("rule-protocol").value;

        const enabled = ["tcp", "udp", "tcp-udp"].includes(protocol);

        const sourcePort = document.getElementById("source-port");
        const destinationPort =
            document.getElementById("destination-port");

        sourcePort.disabled = !enabled;
        destinationPort.disabled = !enabled;

        if (!enabled) {
            sourcePort.value = "";
            destinationPort.value = "";
        }
    }


    // ==================================================
    // MODAL
    // ==================================================

    function openModal(rule = null) {
        if (saving) return;

        form.reset();

        document.getElementById("rule-id").value =
            rule?.id || "";

        document.getElementById("rule-action").value =
            rule?.action || "pass";

        document.getElementById("rule-family").value =
            rule?.family || "any";

        document.getElementById("rule-protocol").value =
            rule?.protocol || "any";

        document.getElementById("rule-description").value =
            rule?.description || "";

        document.getElementById("rule-enabled").checked =
            rule ? rule.enabled !== false : true;

        document.getElementById("rule-log").checked =
            rule?.log === true;

        document.getElementById("rule-modal-title").textContent =
            rule ? "Edit Firewall Rule" : "Add Firewall Rule";

        floatingOptions.classList.toggle(
            "hidden",
            activeTab !== "floating"
        );

        document.getElementById("rule-direction").value =
            rule?.direction || "in";

        document.getElementById("rule-quick").checked =
            rule?.quick === true;

        document.querySelectorAll(
            'input[name="floating-interface"]'
        ).forEach(input => {
            input.checked =
                (rule?.interfaces || []).includes(input.value);
        });

        setAddressInput("source", rule?.source);
        setAddressInput("destination", rule?.destination);

        document.getElementById("source-port").value =
            rule?.sourcePort || "";

        document.getElementById("destination-port").value =
            rule?.destinationPort || "";

        updateProtocolFields();

        modal.classList.remove("hidden");

        document.getElementById("rule-action").focus();
    }

    function closeModal() {
        modal.classList.add("hidden");
    }


    // ==================================================
    // BUILD RULE
    // ==================================================

    function buildRule() {
        const id = document.getElementById("rule-id").value;

        const rule = {
            id: id || generateId(),

            enabled:
                document.getElementById("rule-enabled").checked,

            action:
                document.getElementById("rule-action").value,

            family:
                document.getElementById("rule-family").value,

            protocol:
                document.getElementById("rule-protocol").value,

            source:
                getAddressInput("source"),

            sourcePort:
                document.getElementById("source-port").value.trim(),

            destination:
                getAddressInput("destination"),

            destinationPort:
                document.getElementById("destination-port").value.trim(),

            log:
                document.getElementById("rule-log").checked,

            description:
                document.getElementById("rule-description").value.trim()
        };

        if (activeTab === "floating") {
            rule.direction =
                document.getElementById("rule-direction").value;

            rule.quick =
                document.getElementById("rule-quick").checked;

            rule.interfaces = Array.from(
                document.querySelectorAll(
                    'input[name="floating-interface"]:checked'
                )
            ).map(input => input.value);
        }

        return rule;
    }


    // ==================================================
    // VALIDATE RULE
    // ==================================================

    function validateRule(rule) {
        if (rule.source.type === "host" || rule.source.type === "network") {
            if (!rule.source.address) {
                return "Please enter a source address.";
            }
        }

        if (rule.source.type === "range") {
            if (!rule.source.start || !rule.source.end) {
                return "Please enter both source range addresses.";
            }
        }

        if (
            rule.destination.type === "host" ||
            rule.destination.type === "network"
        ) {
            if (!rule.destination.address) {
                return "Please enter a destination address.";
            }
        }

        if (rule.destination.type === "range") {
            if (!rule.destination.start || !rule.destination.end) {
                return "Please enter both destination range addresses.";
            }
        }

        if (activeTab === "floating" && rule.interfaces.length === 0) {
            return "Please select at least one interface for this floating rule.";
        }

        return null;
    }


    // ==================================================
    // SUBMIT RULE
    // ==================================================

    form.addEventListener("submit", async event => {
        event.preventDefault();

        if (saving) return;

        const rule = buildRule();

        const validationError = validateRule(rule);

        if (validationError) {
            setStatus(validationError, "error");
            return;
        }

        const rules = [...currentRules()];

        const index = rules.findIndex(item => item.id === rule.id);

        if (index >= 0) {
            rules[index] = {
                ...rules[index],
                ...rule
            };
        } else {
            rules.push(rule);
        }

        if (activeTab === "floating") {
            firewallData.floating = rules;
        } else {
            firewallData.rules[activeTab] = rules;
        }

        closeModal();

        await saveCurrentRules();
    });


    // ==================================================
    // EDIT / DELETE
    // ==================================================

    tableBody.addEventListener("click", async event => {
        const button = event.target.closest("button[data-action]");

        if (!button || saving) return;

        const id = button.dataset.id;
        const rules = currentRules();

        const rule = rules.find(item => item.id === id);

        if (!rule) return;

        if (button.dataset.action === "edit") {
            openModal(rule);
            return;
        }

        if (button.dataset.action === "delete") {
            if (!confirm("Delete this firewall rule?")) {
                return;
            }

            const updated = rules.filter(item => item.id !== id);

            if (activeTab === "floating") {
                firewallData.floating = updated;
            } else {
                firewallData.rules[activeTab] = updated;
            }

            await saveCurrentRules();
        }
    });


    // ==================================================
    // EVENT LISTENERS
    // ==================================================

    tabs.addEventListener("click", event => {
        const button = event.target.closest(".firewall-tab");

        if (!button) return;

        switchTab(button.dataset.tab);
    });


    // Add Rule
    addButton.addEventListener("click", event => {
        event.preventDefault();

        openModal();
    });


    // Apply Changes
    applyButton.addEventListener("click", applyFirewallRules);


    // Refresh
    refreshButton.addEventListener("click", loadFirewallData);


    // Close modal
    modal.querySelectorAll("[data-close-modal]").forEach(button => {
        button.addEventListener("click", closeModal);
    });


    // Address type
    document.getElementById("source-type").addEventListener("change", () => {
        updateAddressFields("source");
    });

    document.getElementById("destination-type").addEventListener("change", () => {
        updateAddressFields("destination");
    });


    // Protocol
    document.getElementById("rule-protocol").addEventListener("change", () => {
        updateProtocolFields();
    });


    // Escape key
    document.addEventListener("keydown", event => {
        if (
            event.key === "Escape" &&
            !modal.classList.contains("hidden")
        ) {
            closeModal();
        }
    });


    // ==================================================
    // INITIALIZE
    // ==================================================

    switchTab("floating");

    loadFirewallData();

    refreshTimer = setInterval(() => {
        loadFirewallData();
    }, 5000);

    window.addEventListener("beforeunload", () => {
        if (refreshTimer) {
            clearInterval(refreshTimer);
        }
    });

});