document.addEventListener("DOMContentLoaded", () => {

    // ==========================================
    // DOM ELEMENTS
    // ==========================================

    const elements = {
        wanInterface: document.getElementById("wan-interface"),

        natMode: document.getElementById("nat-mode"),

        oneToOneRows: document.getElementById("one-to-one-rows"),
        portForwardRows: document.getElementById("port-forward-rows"),
        outboundRows: document.getElementById("outbound-rule-rows"),

        addOneToOneButton: document.getElementById("add-one-to-one-button"),
        addPortForwardButton: document.getElementById("add-port-forward-button"),
        addOutboundButton: document.getElementById("add-outbound-rule-button"),

        saveButton: document.getElementById("save-nat-button"),
        applyButton: document.getElementById("apply-nat-button"),

        status: document.getElementById("nat-status"),

        modal: document.getElementById("nat-modal"),
        modalTitle: document.getElementById("nat-modal-title"),
        modalClose: document.getElementById("nat-modal-close"),

        form: document.getElementById("nat-rule-form"),
        ruleId: document.getElementById("nat-rule-id"),
        ruleType: document.getElementById("nat-rule-type"),

        oneToOneFields: document.getElementById("one-to-one-fields"),
        portForwardFields: document.getElementById("port-forward-fields"),
        outboundFields: document.getElementById("outbound-fields"),

        oneToOneExternal: document.getElementById("one-to-one-external"),
        oneToOneInternal: document.getElementById("one-to-one-internal"),

        pfProtocol: document.getElementById("pf-protocol"),
        pfExternalAddress: document.getElementById("pf-external-address"),
        pfExternalPort: document.getElementById("pf-external-port"),
        pfInternalAddress: document.getElementById("pf-internal-address"),
        pfInternalPort: document.getElementById("pf-internal-port"),

        outboundSource: document.getElementById("outbound-source"),
        outboundDestination: document.getElementById("outbound-destination"),
        outboundTranslation: document.getElementById("outbound-translation"),

        description: document.getElementById("nat-rule-description"),
        enabled: document.getElementById("nat-rule-enabled"),

        cancelButton: document.getElementById("nat-rule-cancel")
    };

    // ==========================================
    // STATE
    // ==========================================

    let config = {
        version: 1,
        wanInterface: "",
        oneToOne: [],
        portForward: [],
        outbound: {
            mode: "automatic",
            rules: []
        }
    };

    let interfaces = [];

    let editingRule = false;

    // ==========================================
    // HELPERS
    // ==========================================

    function generateId() {
        if (crypto.randomUUID) {
            return crypto.randomUUID();
        }

        return (
            Date.now().toString(36) +
            Math.random().toString(36).substring(2)
        );
    }

    function escapeHTML(value) {
        return String(value ?? "").replace(
            /[&<>"']/g,
            character => ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#039;"
            })[character]
        );
    }

    function showStatus(message, type = "success") {
        elements.status.textContent = message;

        elements.status.className = `status ${type}`;
    }

    function clearStatus() {
        elements.status.textContent = "";
        elements.status.className = "status";
    }

    function setLoading(button, loading, text) {
        if (loading) {
            button.dataset.originalText = button.textContent;
            button.disabled = true;
            button.textContent = text;
        } else {
            button.disabled = false;

            if (button.dataset.originalText) {
                button.textContent = button.dataset.originalText;
            }
        }
    }

    async function apiRequest(url, options = {}) {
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

        if (!response.ok || !result.success) {
            throw new Error(
                result.error || "NAT request failed."
            );
        }

        return result;
    }

    function normalizeConfig(data) {
        return {
            version: data.version || 1,

            wanInterface: data.wanInterface || "",

            oneToOne: Array.isArray(data.oneToOne)
                ? data.oneToOne
                : [],

            portForward: Array.isArray(data.portForward)
                ? data.portForward
                : [],

            outbound: {
                mode: data.outbound?.mode || "automatic",

                rules: Array.isArray(data.outbound?.rules)
                    ? data.outbound.rules
                    : []
            }
        };
    }

    // ==========================================
    // LOAD CONFIGURATION
    // ==========================================

    async function loadConfiguration() {
        try {
            const result = await apiRequest("/nat/data");

            config = normalizeConfig(result.config);

            interfaces = result.interfaces || [];

            renderWanInterfaces();

            renderConfiguration();

        } catch (error) {
            console.error("Unable to load NAT:", error);

            showStatus(
                error.message || "Unable to load NAT configuration.",
                "error"
            );
        }
    }

    // ==========================================
    // WAN INTERFACE
    // ==========================================

    function renderWanInterfaces() {
        elements.wanInterface.innerHTML = `
            <option value="">Select WAN interface</option>
        `;

        interfaces.forEach(iface => {
            const option = document.createElement("option");

            option.value = iface.name;

            option.textContent = iface.name;

            elements.wanInterface.appendChild(option);
        });

        elements.wanInterface.value = config.wanInterface || "";
    }

    // ==========================================
    // RENDER CONFIGURATION
    // ==========================================

    function renderConfiguration() {
        elements.natMode.value = config.outbound.mode;

        renderOneToOneRules();
        renderPortForwardRules();
        renderOutboundRules();
    }

    // ==========================================
    // 1:1 NAT
    // ==========================================

    function renderOneToOneRules() {
        const rules = config.oneToOne;

        if (!rules.length) {
            elements.oneToOneRows.innerHTML = `
                <tr>
                    <td colspan="5" class="table-empty">
                        No 1:1 NAT rules configured.
                    </td>
                </tr>
            `;

            return;
        }

        elements.oneToOneRows.innerHTML = rules.map(rule => `
            <tr>
                <td>${escapeHTML(rule.externalAddress)}</td>

                <td>${escapeHTML(rule.internalAddress)}</td>

                <td>${escapeHTML(rule.description || "-")}</td>

                <td>
                    <span class="nat-status-badge ${rule.enabled ? "enabled" : "disabled"}">
                        ${rule.enabled ? "Enabled" : "Disabled"}
                    </span>
                </td>

                <td>
                    <div class="nat-row-actions">

                        <button
                            type="button"
                            class="nat-action-button"
                            data-action="toggle"
                            data-type="oneToOne"
                            data-id="${escapeHTML(rule.id)}">

                            ${rule.enabled ? "Disable" : "Enable"}

                        </button>

                        <button
                            type="button"
                            class="nat-action-button"
                            data-action="edit"
                            data-type="oneToOne"
                            data-id="${escapeHTML(rule.id)}">

                            Edit

                        </button>

                        <button
                            type="button"
                            class="nat-action-button danger"
                            data-action="delete"
                            data-type="oneToOne"
                            data-id="${escapeHTML(rule.id)}">

                            Delete

                        </button>

                    </div>
                </td>
            </tr>
        `).join("");
    }

    // ==========================================
    // PORT FORWARD
    // ==========================================

    function renderPortForwardRules() {
        const rules = config.portForward;

        if (!rules.length) {
            elements.portForwardRows.innerHTML = `
                <tr>
                    <td colspan="7" class="table-empty">
                        No Port Forward rules configured.
                    </td>
                </tr>
            `;

            return;
        }

        elements.portForwardRows.innerHTML = rules.map(rule => `
            <tr>
                <td>${escapeHTML(rule.protocol.toUpperCase())}</td>

                <td>${escapeHTML(rule.externalAddress)}</td>

                <td>${escapeHTML(rule.externalPort)}</td>

                <td>${escapeHTML(rule.internalAddress)}</td>

                <td>${escapeHTML(rule.internalPort)}</td>

                <td>
                    <span class="nat-status-badge ${rule.enabled ? "enabled" : "disabled"}">
                        ${rule.enabled ? "Enabled" : "Disabled"}
                    </span>
                </td>

                <td>
                    <div class="nat-row-actions">

                        <button
                            type="button"
                            class="nat-action-button"
                            data-action="toggle"
                            data-type="portForward"
                            data-id="${escapeHTML(rule.id)}">

                            ${rule.enabled ? "Disable" : "Enable"}

                        </button>

                        <button
                            type="button"
                            class="nat-action-button"
                            data-action="edit"
                            data-type="portForward"
                            data-id="${escapeHTML(rule.id)}">

                            Edit

                        </button>

                        <button
                            type="button"
                            class="nat-action-button danger"
                            data-action="delete"
                            data-type="portForward"
                            data-id="${escapeHTML(rule.id)}">

                            Delete

                        </button>

                    </div>
                </td>
            </tr>
        `).join("");
    }

    // ==========================================
    // OUTBOUND NAT
    // ==========================================

    function renderOutboundRules() {
        const rules = config.outbound.rules;

        if (!rules.length) {
            elements.outboundRows.innerHTML = `
                <tr>
                    <td colspan="6" class="table-empty">
                        No manual Outbound NAT rules configured.
                    </td>
                </tr>
            `;

            return;
        }

        elements.outboundRows.innerHTML = rules.map(rule => `
            <tr>
                <td>${escapeHTML(rule.source)}</td>

                <td>${escapeHTML(rule.destination)}</td>

                <td>${escapeHTML(rule.translationAddress)}</td>

                <td>${escapeHTML(rule.description || "-")}</td>

                <td>
                    <span class="nat-status-badge ${rule.enabled ? "enabled" : "disabled"}">
                        ${rule.enabled ? "Enabled" : "Disabled"}
                    </span>
                </td>

                <td>
                    <div class="nat-row-actions">

                        <button
                            type="button"
                            class="nat-action-button"
                            data-action="toggle"
                            data-type="outbound"
                            data-id="${escapeHTML(rule.id)}">

                            ${rule.enabled ? "Disable" : "Enable"}

                        </button>

                        <button
                            type="button"
                            class="nat-action-button"
                            data-action="edit"
                            data-type="outbound"
                            data-id="${escapeHTML(rule.id)}">

                            Edit

                        </button>

                        <button
                            type="button"
                            class="nat-action-button danger"
                            data-action="delete"
                            data-type="outbound"
                            data-id="${escapeHTML(rule.id)}">

                            Delete

                        </button>

                    </div>
                </td>
            </tr>
        `).join("");
    }

    // ==========================================
    // MODAL
    // ==========================================

    function openModal(type, rule = null) {
        elements.form.reset();

        elements.ruleId.value = rule?.id || "";

        elements.ruleType.value = type;

        elements.enabled.checked = rule
            ? rule.enabled
            : true;

        elements.description.value =
            rule?.description || "";

        elements.oneToOneFields.hidden = type !== "oneToOne";

        elements.portForwardFields.hidden = type !== "portForward";

        elements.outboundFields.hidden = type !== "outbound";

        elements.modalTitle.textContent = rule
            ? "Edit NAT Rule"
            : "Add NAT Rule";

        if (type === "oneToOne" && rule) {
            elements.oneToOneExternal.value =
                rule.externalAddress || "";

            elements.oneToOneInternal.value =
                rule.internalAddress || "";
        }

        if (type === "portForward" && rule) {
            elements.pfProtocol.value =
                rule.protocol || "tcp";

            elements.pfExternalAddress.value =
                rule.externalAddress || "any";

            elements.pfExternalPort.value =
                rule.externalPort || "";

            elements.pfInternalAddress.value =
                rule.internalAddress || "";

            elements.pfInternalPort.value =
                rule.internalPort || "";
        }

        if (type === "outbound" && rule) {
            elements.outboundSource.value =
                rule.source || "any";

            elements.outboundDestination.value =
                rule.destination || "any";

            elements.outboundTranslation.value =
                rule.translationAddress || "interface";
        }

        elements.modal.classList.add("active");

        elements.modal.setAttribute("aria-hidden", "false");
    }

    function closeModal() {
        elements.modal.classList.remove("active");

        elements.modal.setAttribute("aria-hidden", "true");

        elements.form.reset();
    }

    // ==========================================
    // GET RULE COLLECTION
    // ==========================================

    function getRuleCollection(type) {
        switch (type) {
            case "oneToOne":
                return config.oneToOne;

            case "portForward":
                return config.portForward;

            case "outbound":
                return config.outbound.rules;

            default:
                return null;
        }
    }

    // ==========================================
    // CREATE RULE DATA
    // ==========================================

    function getFormRule() {
        const type = elements.ruleType.value;

        const id = elements.ruleId.value || generateId();

        const enabled = elements.enabled.checked;

        const description = elements.description.value.trim();

        if (type === "oneToOne") {
            return {
                id,
                enabled,
                externalAddress:
                    elements.oneToOneExternal.value.trim(),

                internalAddress:
                    elements.oneToOneInternal.value.trim(),

                description
            };
        }

        if (type === "portForward") {
            return {
                id,
                enabled,

                protocol: elements.pfProtocol.value,

                externalAddress:
                    elements.pfExternalAddress.value.trim() || "any",

                externalPort:
                    Number(elements.pfExternalPort.value),

                internalAddress:
                    elements.pfInternalAddress.value.trim(),

                internalPort:
                    Number(elements.pfInternalPort.value),

                description
            };
        }

        if (type === "outbound") {
            return {
                id,
                enabled,

                source:
                    elements.outboundSource.value.trim() || "any",

                destination:
                    elements.outboundDestination.value.trim() || "any",

                translationAddress:
                    elements.outboundTranslation.value.trim(),

                description
            };
        }

        throw new Error("Invalid NAT rule type.");
    }

    // ==========================================
    // SAVE RULE LOCALLY
    // ==========================================

    function saveRuleLocally(rule) {
        const type = elements.ruleType.value;

        const collection = getRuleCollection(type);

        if (!collection) {
            throw new Error("Invalid NAT rule collection.");
        }

        const index = collection.findIndex(
            item => item.id === rule.id
        );

        if (index >= 0) {
            collection[index] = rule;
        } else {
            collection.push(rule);
        }

        renderConfiguration();

        closeModal();

        showStatus(
            "Rule updated locally. Remember to save NAT configuration.",
            "success"
        );
    }

    // ==========================================
    // EDIT / DELETE / TOGGLE
    // ==========================================

    function findRule(type, id) {
        const collection = getRuleCollection(type);

        return collection?.find(
            rule => rule.id === id
        );
    }

    function handleRuleAction(action, type, id) {
        const collection = getRuleCollection(type);

        if (!collection) {
            return;
        }

        const rule = findRule(type, id);

        if (!rule) {
            showStatus("Rule not found.", "error");
            return;
        }

        if (action === "edit") {
            openModal(type, rule);
            return;
        }

        if (action === "toggle") {
            rule.enabled = !rule.enabled;

            renderConfiguration();

            showStatus(
                "Rule status changed. Save configuration to keep changes.",
                "success"
            );

            return;
        }

        if (action === "delete") {
            if (!confirm("Delete this NAT rule?")) {
                return;
            }

            const index = collection.findIndex(
                item => item.id === id
            );

            if (index !== -1) {
                collection.splice(index, 1);
            }

            renderConfiguration();

            showStatus(
                "Rule deleted. Save configuration to keep changes.",
                "success"
            );
        }
    }

    // ==========================================
    // VALIDATE CONFIGURATION
    // ==========================================

    function validateConfiguration() {
        if (!config.wanInterface) {
            throw new Error("Please select a WAN interface.");
        }

        const available = interfaces.some(
            iface => iface.name === config.wanInterface
        );

        if (!available) {
            throw new Error("Selected WAN interface does not exist.");
        }

        for (const rule of config.oneToOne) {
            if (
                !rule.externalAddress ||
                !rule.internalAddress
            ) {
                throw new Error(
                    "1:1 NAT requires external and internal IP addresses."
                );
            }
        }

        for (const rule of config.portForward) {
            if (
                !rule.internalAddress ||
                !rule.externalPort ||
                !rule.internalPort
            ) {
                throw new Error(
                    "Port Forward requires internal address and valid ports."
                );
            }
        }

        for (const rule of config.outbound.rules) {
            if (!rule.translationAddress) {
                throw new Error(
                    "Outbound NAT requires a translation address."
                );
            }
        }
    }

    // ==========================================
    // BUILD API PAYLOAD
    // ==========================================

    function buildPayload() {
        const wanInterface = elements.wanInterface.value;

        return {
            version: 1,

            wanInterface,

            oneToOne: config.oneToOne.map(rule => ({
                ...rule,
                interface: wanInterface
            })),

            portForward: config.portForward.map(rule => ({
                ...rule,
                interface: wanInterface
            })),

            outbound: {
                mode: elements.natMode.value,

                rules: config.outbound.rules.map(rule => ({
                    ...rule,
                    interface: wanInterface
                }))
            }
        };
    }

    // ==========================================
    // SAVE CONFIGURATION
    // ==========================================

    async function saveConfiguration() {
        setLoading(
            elements.saveButton,
            true,
            "Saving..."
        );

        try {
            config.wanInterface = elements.wanInterface.value;

            config.outbound.mode = elements.natMode.value;

            validateConfiguration();

            const payload = buildPayload();

            const result = await apiRequest("/nat/data", {
                method: "PUT",
                body: JSON.stringify(payload)
            });

            config = normalizeConfig(result.config);

            renderConfiguration();

            showStatus(
                result.message || "NAT configuration saved.",
                "success"
            );

        } catch (error) {
            console.error("NAT save error:", error);

            showStatus(error.message, "error");

        } finally {
            setLoading(
                elements.saveButton,
                false
            );
        }
    }

    // ==========================================
    // APPLY CONFIGURATION
    // ==========================================

    async function applyConfiguration() {
        setLoading(
            elements.applyButton,
            true,
            "Applying..."
        );

        try {
            const result = await apiRequest("/nat/apply", {
                method: "POST"
            });

            showStatus(
                result.message || "NAT configuration applied.",
                "success"
            );

        } catch (error) {
            console.error("NAT apply error:", error);

            showStatus(error.message, "error");

        } finally {
            setLoading(
                elements.applyButton,
                false
            );
        }
    }

    // ==========================================
    // EVENT LISTENERS
    // ==========================================

    elements.addOneToOneButton.addEventListener("click", () => {
        openModal("oneToOne");
    });

    elements.addPortForwardButton.addEventListener("click", () => {
        openModal("portForward");
    });

    elements.addOutboundButton.addEventListener("click", () => {
        openModal("outbound");
    });

    elements.modalClose.addEventListener("click", closeModal);

    elements.cancelButton.addEventListener("click", closeModal);

    elements.modal.addEventListener("click", event => {
        if (event.target === elements.modal) {
            closeModal();
        }
    });

    elements.form.addEventListener("submit", event => {
        event.preventDefault();

        try {
            const rule = getFormRule();

            saveRuleLocally(rule);

        } catch (error) {
            showStatus(error.message, "error");
        }
    });

    elements.saveButton.addEventListener(
        "click",
        saveConfiguration
    );

    elements.applyButton.addEventListener(
        "click",
        applyConfiguration
    );

    elements.wanInterface.addEventListener("change", () => {
        config.wanInterface = elements.wanInterface.value;

        clearStatus();
    });

    elements.natMode.addEventListener("change", () => {
        config.outbound.mode = elements.natMode.value;

        clearStatus();
    });

    // ==========================================
    // DELEGATED RULE ACTIONS
    // ==========================================

    document.addEventListener("click", event => {
        const button = event.target.closest(
            "[data-action][data-type][data-id]"
        );

        if (!button) {
            return;
        }

        handleRuleAction(
            button.dataset.action,
            button.dataset.type,
            button.dataset.id
        );
    });

    // ==========================================
    // INITIALIZE
    // ==========================================

    loadConfiguration();

});