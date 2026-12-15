document.addEventListener("DOMContentLoaded", () => {
    const modeSelect = document.getElementById("nat-mode");
    const applyButton = document.getElementById("apply-nat-button");
    const status = document.getElementById("nat-status");

    const rows = document.getElementById("nat-rule-rows");
    const form = document.getElementById("nat-rule-form");

    const ruleId = document.getElementById("nat-rule-id");
    const sourceInput = document.getElementById("nat-source");
    const descriptionInput = document.getElementById("nat-description");

    const saveRuleButton = document.getElementById("nat-rule-save");
    const cancelRuleButton = document.getElementById("nat-rule-cancel");

    let rules = [];
    let originalConfig = null;
    let isApplying = false;

    // ----------------------------------------
    // API REQUEST
    // ----------------------------------------

    async function apiRequest(url, options = {}) {
        const response = await fetch(url, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...(options.headers || {})
            }
        });

        let data;

        try {
            data = await response.json();
        } catch {
            throw new Error("Invalid server response.");
        }

        if (!response.ok || data.success === false) {
            throw new Error(data.error || "Request failed.");
        }

        return data;
    }

    // ----------------------------------------
    // STATUS
    // ----------------------------------------

    function showStatus(message, type = "") {
        status.textContent = message;
        status.className = "status";

        if (type) {
            status.classList.add(type);
        }
    }

    // ----------------------------------------
    // FORM
    // ----------------------------------------

    function resetForm() {
        ruleId.value = "";
        sourceInput.value = "";
        descriptionInput.value = "";

        saveRuleButton.textContent = "Add Rule";
    }

    function editRule(rule) {
        ruleId.value = rule.id;
        sourceInput.value = rule.source;
        descriptionInput.value = rule.description || "";

        saveRuleButton.textContent = "Update Rule";

        sourceInput.focus();
    }

    // ----------------------------------------
    // RENDER RULES
    // ----------------------------------------

    function renderRules() {
        rows.innerHTML = "";

        if (rules.length === 0) {
            const tr = document.createElement("tr");
            const td = document.createElement("td");

            td.colSpan = 4;
            td.className = "table-empty";
            td.textContent = "No manual NAT rules configured.";

            tr.appendChild(td);
            rows.appendChild(tr);

            return;
        }

        rules.forEach(rule => {
            const tr = document.createElement("tr");

            // Source
            const sourceCell = document.createElement("td");
            sourceCell.textContent = rule.source;

            // Description
            const descriptionCell = document.createElement("td");
            descriptionCell.textContent = rule.description || "-";

            // Status
            const statusCell = document.createElement("td");

            statusCell.textContent =
                rule.enabled === false ? "Disabled" : "Enabled";

            // Actions
            const actionCell = document.createElement("td");

            // Edit
            const editButton = document.createElement("button");

            editButton.type = "button";
            editButton.textContent = "Edit";
            editButton.className = "secondary-button";

            editButton.addEventListener("click", () => {
                editRule(rule);
            });

            // Toggle
            const toggleButton = document.createElement("button");

            toggleButton.type = "button";
            toggleButton.textContent =
                rule.enabled === false ? "Enable" : "Disable";

            toggleButton.className = "secondary-button";

            toggleButton.addEventListener("click", () => {
                rule.enabled = rule.enabled === false;

                renderRules();

                showStatus(
                    "Rule status changed. Apply changes to activate.",
                    "success"
                );
            });

            // Delete
            const deleteButton = document.createElement("button");

            deleteButton.type = "button";
            deleteButton.textContent = "Delete";
            deleteButton.className = "danger-button";

            deleteButton.addEventListener("click", () => {
                const confirmed = confirm(
                    `Delete NAT rule "${rule.source}"?`
                );

                if (!confirmed) {
                    return;
                }

                rules = rules.filter(item => item.id !== rule.id);

                if (ruleId.value === rule.id) {
                    resetForm();
                }

                renderRules();

                showStatus(
                    "Rule deleted locally. Apply changes to activate.",
                    "success"
                );
            });

            actionCell.append(
                editButton,
                toggleButton,
                deleteButton
            );

            tr.append(
                sourceCell,
                descriptionCell,
                statusCell,
                actionCell
            );

            rows.appendChild(tr);
        });
    }

    // ----------------------------------------
    // LOAD CONFIGURATION
    // ----------------------------------------

    async function loadData() {
        const data = await apiRequest("/nat/data");

        if (
            !data.config ||
            !data.config.outbound ||
            !Array.isArray(data.config.outbound.rules)
        ) {
            throw new Error("Invalid NAT configuration received.");
        }

        originalConfig = JSON.parse(
            JSON.stringify(data.config)
        );

        modeSelect.value = data.config.outbound.mode;

        rules = data.config.outbound.rules.map(rule => ({
            id: rule.id,
            enabled: rule.enabled !== false,
            source: rule.source || "",
            description: rule.description || ""
        }));

        renderRules();
    }

    // ----------------------------------------
    // ADD / UPDATE RULE
    // ----------------------------------------

    form.addEventListener("submit", event => {
        event.preventDefault();

        if (isApplying) {
            return;
        }

        const source = sourceInput.value.trim();
        const description = descriptionInput.value.trim();

        if (!source) {
            showStatus("Source network is required.", "error");
            return;
        }

        if (description.length > 200) {
            showStatus(
                "Description must be 200 characters or fewer.",
                "error"
            );
            return;
        }

        if (ruleId.value) {
            const rule = rules.find(
                item => item.id === ruleId.value
            );

            if (!rule) {
                showStatus("NAT rule not found.", "error");
                return;
            }

            rule.source = source;
            rule.description = description;

            showStatus(
                "Rule updated locally. Apply changes to save.",
                "success"
            );

        } else {
            rules.push({
                id: crypto.randomUUID(),
                enabled: true,
                source,
                description
            });

            showStatus(
                "Rule added locally. Apply changes to save.",
                "success"
            );
        }

        resetForm();
        renderRules();
    });

    // ----------------------------------------
    // CANCEL EDITING
    // ----------------------------------------

    cancelRuleButton.addEventListener("click", () => {
        resetForm();
    });

    // ----------------------------------------
    // APPLY NAT CONFIGURATION
    // ----------------------------------------

    applyButton.addEventListener("click", async () => {
        if (isApplying) {
            return;
        }

        try {
            isApplying = true;
            applyButton.disabled = true;

            showStatus("Validating and applying Outbound NAT...");

            const payload = {
                outbound: {
                    mode: modeSelect.value,
                    rules: rules.map(rule => ({
                        id: rule.id,
                        enabled: rule.enabled !== false,
                        source: rule.source,
                        description: rule.description
                    }))
                }
            };

            const result = await apiRequest("/nat/apply", {
                method: "POST",
                body: JSON.stringify(payload)
            });

            // Update local state from server response.
            if (result.config) {
                originalConfig = JSON.parse(
                    JSON.stringify(result.config)
                );

                modeSelect.value = result.config.outbound.mode;

                rules = result.config.outbound.rules.map(rule => ({
                    id: rule.id,
                    enabled: rule.enabled !== false,
                    source: rule.source,
                    description: rule.description || ""
                }));

                renderRules();
            }

            showStatus(
                result.message || "Outbound NAT applied successfully.",
                "success"
            );

        } catch (error) {
            // Keep local changes so the user can correct and retry.
            showStatus(error.message, "error");

        } finally {
            isApplying = false;
            applyButton.disabled = false;
        }
    });

    // ----------------------------------------
    // INITIALIZE
    // ----------------------------------------

    async function initialize() {
        try {
            applyButton.disabled = true;

            showStatus("Loading NAT configuration...");

            await loadData();

            showStatus("NAT configuration loaded.", "success");

        } catch (error) {
            showStatus(error.message, "error");

        } finally {
            applyButton.disabled = false;
        }
    }

    initialize();
});