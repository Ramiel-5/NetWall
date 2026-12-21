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

    for (const [key, value] of Object.entries(elements)) {
        if (!value) {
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
    let applying = false;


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
        if (window.crypto?.randomUUID) {
            return window.crypto.randomUUID();
        }

        return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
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


    function setCurrentRules(rules) {
        if (activeTab === "floating") {
            firewallData.floating = rules;
        } else {
            firewallData.rules[activeTab] = rules;
        }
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
                result.message ||
                result.error ||
                `Request failed (${response.status}).`
            );
        }

        return result;
    }


    // ==================================================
    // LOAD FIREWALL DATA
    // ==================================================

    async function loadFirewallData() {
        if (
            saving ||
            applying ||
            !modal.classList.contains("hidden")
        ) {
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

            if (
                !firewallData.rules ||
                typeof firewallData.rules !== "object" ||
                Array.isArray(firewallData.rules)
            ) {
                firewallData.rules = {};
            }

            renderRules();

            setStatus(
                "Firewall configuration loaded.",
                "success"
            );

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
        if (saving || applying) {
            return false;
        }

        // Capture the current tab and rules before sending.
        const tab = activeTab;
        const rules = [...currentRules()];

        saving = true;
        addButton.disabled = true;
        refreshButton.disabled = true;

        try {
            const result = await request(
                `/firewall/api/${encodeURIComponent(tab)}`,
                {
                    method: "PUT",
                    body: JSON.stringify({
                        rules
                    })
                }
            );

            if (!Array.isArray(result.rules)) {
                throw new Error("Server returned invalid rules.");
            }

            // Update the correct tab.
            if (tab === "floating") {
                firewallData.floating = result.rules;
            } else {
                firewallData.rules[tab] = result.rules;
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
            refreshButton.disabled = false;
        }
    }


    // ==================================================
    // APPLY FIREWALL
    // ==================================================

    async function applyFirewallRules() {
        if (saving || applying) {
            return;
        }

        if (!confirm("Apply the current firewall rules to nftables?")) {
            return;
        }

        applying = true;
        applyButton.disabled = true;
        addButton.disabled = true;
        refreshButton.disabled = true;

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
            applying = false;
            applyButton.disabled = false;
            addButton.disabled = false;
            refreshButton.disabled = false;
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
        // Prevent switching while saving or applying.
        if (saving || applying) {
            return;
        }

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

        tableBody.innerHTML = rules.map((rule, index) => {

            const disabledClass =
                rule.enabled === false ? "rule-disabled" : "";

            return `
                <tr class="${disabledClass}">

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

                    <td>
                        ${formatNumber(rule.packets)}
                    </td>

                    <td>
                        ${formatBytes(rule.bytes)}
                    </td>

                    <td class="rule-description">
                        ${escapeHtml(rule.description || "-")}
                    </td>

                    <td>
                        <div class="rule-actions">

                            <button
                                type="button"
                                class="rule-order-button"
                                data-action="move-up"
                                data-id="${escapeHtml(rule.id)}"
                                title="Move up"
                                ${index === 0 ? "disabled" : ""}>
                                ▲
                            </button>

                            <button
                                type="button"
                                class="rule-order-button"
                                data-action="move-down"
                                data-id="${escapeHtml(rule.id)}"
                                title="Move down"
                                ${index === rules.length - 1 ? "disabled" : ""}>
                                ▼
                            </button>

                            <button
                                type="button"
                                class="rule-toggle-button"
                                data-action="toggle"
                                data-id="${escapeHtml(rule.id)}">
                                ${rule.enabled === false ? "Enable" : "Disable"}
                            </button>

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
            `;
        }).join("");
    }


    // ==================================================
    // MOVE RULE
    // ==================================================

    async function moveRule(id, direction) {
        const rules = [...currentRules()];

        const index = rules.findIndex(rule => rule.id === id);

        if (index < 0) return;

        const targetIndex = direction === "up"
            ? index - 1
            : index + 1;

        if (targetIndex < 0 || targetIndex >= rules.length) {
            return;
        }

        [rules[index], rules[targetIndex]] =
            [rules[targetIndex], rules[index]];

        setCurrentRules(rules);

        renderRules();

        await saveCurrentRules();
    }


    // ==================================================
    // TOGGLE RULE
    // ==================================================

    async function toggleRule(id) {
        const rules = [...currentRules()];

        const index = rules.findIndex(rule => rule.id === id);

        if (index < 0) return;

        rules[index] = {
            ...rules[index],
            enabled: rules[index].enabled === false
        };

        setCurrentRules(rules);

        renderRules();

        await saveCurrentRules();
    }


    // ==================================================
    // ADDRESS INPUTS
    // ==================================================

    function getAddressInput(prefix) {
        const type =
            document.getElementById(`${prefix}-type`).value;

        if (type === "any") {
            return {
                type: "any"
            };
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
        const type =
            document.getElementById(`${prefix}-type`).value;

        document.getElementById(`${prefix}-address-field`)
            .classList.toggle(
                "hidden",
                type === "any" || type === "range"
            );

        document.getElementById(`${prefix}-start-field`)
            .classList.toggle(
                "hidden",
                type !== "range"
            );

        document.getElementById(`${prefix}-end-field`)
            .classList.toggle(
                "hidden",
                type !== "range"
            );
    }


    // ==================================================
    // PROTOCOL INPUTS
    // ==================================================

    function updateProtocolFields() {
        const protocol =
            document.getElementById("rule-protocol").value;

        const enabled = [
            "tcp",
            "udp",
            "tcp-udp"
        ].includes(protocol);

        const sourcePort =
            document.getElementById("source-port");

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
        if (saving || applying) {
            return;
        }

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
        const id =
            document.getElementById("rule-id").value;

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
        if (
            ["host", "network"].includes(rule.source.type) &&
            !rule.source.address
        ) {
            return "Please enter a source address.";
        }

        if (
            rule.source.type === "range" &&
            (!rule.source.start || !rule.source.end)
        ) {
            return "Please enter both source range addresses.";
        }

        if (
            ["host", "network"].includes(rule.destination.type) &&
            !rule.destination.address
        ) {
            return "Please enter a destination address.";
        }

        if (
            rule.destination.type === "range" &&
            (!rule.destination.start || !rule.destination.end)
        ) {
            return "Please enter both destination range addresses.";
        }

        if (
            activeTab === "floating" &&
            rule.interfaces.length === 0
        ) {
            return "Please select at least one interface for this floating rule.";
        }

        return null;
    }


    // ==================================================
    // SUBMIT RULE
    // ==================================================

    form.addEventListener("submit", async event => {
        event.preventDefault();

        if (saving || applying) {
            return;
        }

        const rule = buildRule();

        const error = validateRule(rule);

        if (error) {
            setStatus(error, "error");
            return;
        }

        const rules = [...currentRules()];

        const index = rules.findIndex(
            item => item.id === rule.id
        );

        if (index >= 0) {
            rules[index] = {
                ...rules[index],
                ...rule
            };
        } else {
            rules.push(rule);
        }

        setCurrentRules(rules);

        closeModal();

        await saveCurrentRules();
    });


    // ==================================================
    // EDIT / DELETE / REORDER / TOGGLE
    // ==================================================

    tableBody.addEventListener("click", async event => {
        const button = event.target.closest("button[data-action]");

        if (!button || saving || applying || button.disabled) {
            return;
        }

        const id = button.dataset.id;

        const rule = currentRules().find(
            item => item.id === id
        );

        if (!rule) {
            return;
        }

        switch (button.dataset.action) {

            case "edit":
                openModal(rule);
                break;

            case "delete": {
                if (!confirm("Delete this firewall rule?")) {
                    return;
                }

                const updated = currentRules().filter(
                    item => item.id !== id
                );

                setCurrentRules(updated);

                renderRules();

                await saveCurrentRules();

                break;
            }

            case "toggle":
                await toggleRule(id);
                break;

            case "move-up":
                await moveRule(id, "up");
                break;

            case "move-down":
                await moveRule(id, "down");
                break;
        }
    });


    // ==================================================
    // EVENT LISTENERS
    // ==================================================

    tabs.addEventListener("click", event => {
        const button = event.target.closest(".firewall-tab");

        if (!button) {
            return;
        }

        switchTab(button.dataset.tab);
    });


    addButton.addEventListener("click", event => {
        event.preventDefault();

        openModal();
    });


    applyButton.addEventListener(
        "click",
        applyFirewallRules
    );


    refreshButton.addEventListener(
        "click",
        loadFirewallData
    );


    modal.querySelectorAll("[data-close-modal]").forEach(button => {
        button.addEventListener("click", closeModal);
    });


    document.getElementById("source-type")
        .addEventListener("change", () => {
            updateAddressFields("source");
        });


    document.getElementById("destination-type")
        .addEventListener("change", () => {
            updateAddressFields("destination");
        });


    document.getElementById("rule-protocol")
        .addEventListener("change", () => {
            updateProtocolFields();
        });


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