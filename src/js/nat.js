document.addEventListener("DOMContentLoaded", () => {
    const modeSelect = document.getElementById("nat-mode");
    const saveModeButton = document.getElementById("save-mode-button");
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

    async function apiRequest(url, options = {}) {
        const response = await fetch(url, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...(options.headers || {})
            }
        });

        const data = await response.json();

        if (!response.ok || data.success === false) {
            throw new Error(data.error || "Request failed");
        }

        return data;
    }

    function showStatus(message, type = "") {
        status.textContent = message;
        status.className = "status";

        if (type) {
            status.classList.add(type);
        }
    }

    function resetForm() {
        ruleId.value = "";
        sourceInput.value = "";
        descriptionInput.value = "";
        saveRuleButton.textContent = "Add Rule";
    }

    function renderRules() {
        rows.innerHTML = "";

        rules.forEach(rule => {
            const tr = document.createElement("tr");

            const sourceCell = document.createElement("td");
            sourceCell.textContent = rule.source;

            const descriptionCell = document.createElement("td");
            descriptionCell.textContent = rule.description || "-";

            const statusCell = document.createElement("td");
            statusCell.textContent =
                rule.enabled === false ? "Disabled" : "Enabled";

            const actionCell = document.createElement("td");

            const editButton = document.createElement("button");
            editButton.type = "button";
            editButton.textContent = "Edit";
            editButton.className = "secondary-button";

            editButton.addEventListener("click", () => {
                ruleId.value = rule.id;
                sourceInput.value = rule.source;
                descriptionInput.value = rule.description || "";
                saveRuleButton.textContent = "Update Rule";
            });

            const toggleButton = document.createElement("button");
            toggleButton.type = "button";
            toggleButton.textContent =
                rule.enabled === false ? "Enable" : "Disable";
            toggleButton.className = "secondary-button";

            toggleButton.addEventListener("click", async () => {
                try {
                    await apiRequest(
                        `/nat/outbound/rules/${encodeURIComponent(rule.id)}/toggle`,
                        { method: "PATCH" }
                    );

                    await loadData();
                    showStatus("Rule status updated. Apply changes to activate.", "success");
                } catch (error) {
                    showStatus(error.message, "error");
                }
            });

            const deleteButton = document.createElement("button");
            deleteButton.type = "button";
            deleteButton.textContent = "Delete";
            deleteButton.className = "danger-button";

            deleteButton.addEventListener("click", async () => {
                try {
                    await apiRequest(
                        `/nat/outbound/rules/${encodeURIComponent(rule.id)}`,
                        { method: "DELETE" }
                    );

                    await loadData();
                    resetForm();

                    showStatus("Rule deleted. Apply changes to activate.", "success");
                } catch (error) {
                    showStatus(error.message, "error");
                }
            });

            actionCell.append(editButton, toggleButton, deleteButton);

            tr.append(
                sourceCell,
                descriptionCell,
                statusCell,
                actionCell
            );

            rows.appendChild(tr);
        });
    }

    async function loadData() {
        const data = await apiRequest("/nat/data");

        modeSelect.value = data.config.outbound.mode;
        rules = data.config.outbound.rules || [];

        renderRules();
    }

    saveModeButton.addEventListener("click", async () => {
        try {
            saveModeButton.disabled = true;
            showStatus("Saving Outbound NAT mode...");

            await apiRequest("/nat/outbound/mode", {
                method: "PUT",
                body: JSON.stringify({
                    mode: modeSelect.value
                })
            });

            showStatus("NAT mode saved. Apply changes to activate.", "success");
        } catch (error) {
            showStatus(error.message, "error");
        } finally {
            saveModeButton.disabled = false;
        }
    });

    applyButton.addEventListener("click", async () => {
        try {
            applyButton.disabled = true;
            showStatus("Applying Outbound NAT...");

            const result = await apiRequest("/nat/apply", {
                method: "POST"
            });

            showStatus(result.message, "success");
        } catch (error) {
            showStatus(error.message, "error");
        } finally {
            applyButton.disabled = false;
        }
    });

    form.addEventListener("submit", async event => {
        event.preventDefault();

        try {
            saveRuleButton.disabled = true;

            const payload = {
                source: sourceInput.value.trim(),
                description: descriptionInput.value.trim()
            };

            if (ruleId.value) {
                await apiRequest(
                    `/nat/outbound/rules/${encodeURIComponent(ruleId.value)}`,
                    {
                        method: "PUT",
                        body: JSON.stringify(payload)
                    }
                );
            } else {
                await apiRequest("/nat/outbound/rules", {
                    method: "POST",
                    body: JSON.stringify(payload)
                });
            }

            resetForm();
            await loadData();

            showStatus("Rule saved. Apply changes to activate.", "success");
        } catch (error) {
            showStatus(error.message, "error");
        } finally {
            saveRuleButton.disabled = false;
        }
    });

    cancelRuleButton.addEventListener("click", resetForm);

    async function initialize() {
        try {
            showStatus("Loading NAT configuration...");
            await loadData();
            showStatus("NAT configuration loaded.", "success");
        } catch (error) {
            showStatus(error.message, "error");
        }
    }

    initialize();
});