(() => {
    const $ = id => document.getElementById(id);
    const tableBody = $("firewall-rule-body");
    const ruleCount = $("rule-count");
    const stateCount = $("state-count");
    const statusText = $("firewall-status");
    const modal = $("rule-modal");
    const form = $("firewall-rule-form");
    const addButton = $("add-rule-btn");
    const applyButton = $("apply-rules-btn");
    const closeButton = $("close-modal-btn");
    const cancelButton = $("cancel-rule-btn");
    const modalTitle = $("modal-title");
    const saveButton = $("save-rule-btn");
    const stateBody = $("firewall-state-body");
    let firewallRules = [];
    let firewallStates = [];
    let busy = false;
    let stateTimer = null;

    async function apiRequest(url, options = {}) {
        const response = await fetch(url, options);
        const responseText = await response.text();
        let data;
        try { data = responseText ? JSON.parse(responseText) : {}; }
        catch { throw new Error(`Server returned an invalid response (${response.status})`); }
        if (!response.ok || data.success !== true) {
            throw new Error(data.error || `Request failed (${response.status})`);
        }
        return data;
    }

    function setStatus(message, isError = false) {
        statusText.textContent = message || "";
        statusText.classList.toggle("error", isError);
    }

    function setBusy(value) {
        busy = value;
        [addButton, applyButton, saveButton].forEach(button => {
            if (button) button.disabled = value;
        });
    }

    function addCell(row, value) {
        const cell = row.insertCell();
        cell.textContent = value == null || value === "" ? "Any" : String(value);
        return cell;
    }

    function actionButton(label, className, handler, disabled = false) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `rule-action-button ${className || ""}`.trim();
        button.textContent = label;
        button.disabled = disabled || busy;
        button.addEventListener("click", handler);
        return button;
    }

    async function loadFirewallRules() {
        try {
            const data = await apiRequest("/firewall/data");
            firewallRules = Array.isArray(data.rules) ? data.rules : [];
            firewallRules.sort((a, b) => (a.position || 0) - (b.position || 0));
            renderFirewallRules();
        } catch (error) {
            tableBody.replaceChildren();
            addCell(tableBody.insertRow(), error.message).colSpan = 12;
            ruleCount.textContent = "0";
            setStatus(error.message, true);
        }
    }

    function renderFirewallRules() {
        tableBody.replaceChildren();
        ruleCount.textContent = String(firewallRules.length);
        if (!firewallRules.length) {
            addCell(tableBody.insertRow(), "No firewall rules configured.").colSpan = 12;
            return;
        }

        firewallRules.forEach((rule, index) => {
            const row = tableBody.insertRow();
            if (!rule.enabled) row.classList.add("disabled-rule");
            addCell(row, index + 1);
            addCell(row, rule.interface);
            addCell(row, ({ ACCEPT: "PASS", DROP: "BLOCK", REJECT: "REJECT" })[rule.action] || rule.action);
            addCell(row, String(rule.protocol || "all").toUpperCase());
            addCell(row, rule.source);
            addCell(row, rule.sourcePort);
            addCell(row, rule.destination);
            addCell(row, rule.destinationPort);
            addCell(row, rule.stateType === "keep" ? "Keep State" : "—");
            addCell(row, rule.description || "-");

            const statusCell = row.insertCell();
            const badge = document.createElement("span");
            badge.className = `rule-status ${rule.enabled ? "enabled" : "disabled"}`;
            badge.textContent = rule.enabled ? "Enabled" : "Disabled";
            statusCell.appendChild(badge);

            const actionsCell = row.insertCell();
            const actions = document.createElement("div");
            actions.className = "rule-actions";
            actions.append(
                actionButton("↑", "", () => moveRule(index, -1), index === 0),
                actionButton("↓", "", () => moveRule(index, 1), index === firewallRules.length - 1),
                actionButton("Edit", "", () => openEditModal(rule)),
                actionButton(rule.enabled ? "Disable" : "Enable", "", () => toggleRule(rule.id)),
                actionButton("Delete", "danger", () => deleteRule(rule.id))
            );
            actionsCell.appendChild(actions);
        });
    }

    function openAddModal() {
        form.reset();
        $("rule-id").value = "";
        $("state-type").value = "keep";
        modalTitle.textContent = "Add Firewall Rule";
        modal.classList.add("active");
        modal.setAttribute("aria-hidden", "false");
        $("interface").focus();
    }

    function openEditModal(rule) {
        form.reset();
        $("rule-id").value = rule.id;
        $("interface").value = rule.interface;
        $("action").value = rule.action;
        $("protocol").value = rule.protocol || "all";
        $("source").value = rule.source || "";
        $("source-port").value = rule.sourcePort || "";
        $("destination").value = rule.destination || "";
        $("destination-port").value = rule.destinationPort || "";
        $("state-type").value = rule.stateType || "keep";
        $("description").value = rule.description || "";
        modalTitle.textContent = "Edit Firewall Rule";
        modal.classList.add("active");
        modal.setAttribute("aria-hidden", "false");
    }

    function closeModal() {
        modal.classList.remove("active");
        modal.setAttribute("aria-hidden", "true");
        form.reset();
    }

    async function saveRule(event) {
        event.preventDefault();
        if (busy) return;
        const id = $("rule-id").value;
        const rule = {
            interface: $("interface").value,
            action: $("action").value,
            protocol: $("protocol").value,
            stateType: $("state-type").value,
            source: $("source").value.trim(),
            sourcePort: $("source-port").value,
            destination: $("destination").value.trim(),
            destinationPort: $("destination-port").value,
            description: $("description").value.trim()
        };

        setBusy(true);
        try {
            const result = await apiRequest(id ? `/firewall/${encodeURIComponent(id)}` : "/firewall", {
                method: id ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(rule)
            });
            closeModal();
            await loadFirewallRules();
            setStatus(result.message);
        } catch (error) {
            setStatus(error.message, true);
            alert(error.message);
        } finally {
            setBusy(false);
            renderFirewallRules();
        }
    }

    async function deleteRule(id) {
        if (busy || !confirm("Delete this firewall rule?")) return;
        setBusy(true);
        try {
            const result = await apiRequest(`/firewall/${encodeURIComponent(id)}`, { method: "DELETE" });
            await loadFirewallRules();
            setStatus(result.message);
        } catch (error) {
            setStatus(error.message, true);
            alert(error.message);
        } finally {
            setBusy(false);
            renderFirewallRules();
        }
    }

    async function toggleRule(id) {
        if (busy) return;
        setBusy(true);
        try {
            const result = await apiRequest(`/firewall/${encodeURIComponent(id)}/toggle`, { method: "PATCH" });
            await loadFirewallRules();
            setStatus(result.message);
        } catch (error) {
            setStatus(error.message, true);
            alert(error.message);
        } finally {
            setBusy(false);
            renderFirewallRules();
        }
    }

    async function moveRule(index, offset) {
        if (busy) return;
        const target = index + offset;
        if (target < 0 || target >= firewallRules.length) return;
        const reordered = [...firewallRules];
        [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
        setBusy(true);
        try {
            const result = await apiRequest("/firewall/reorder", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ids: reordered.map(rule => rule.id) })
            });
            firewallRules = result.rules || reordered;
            renderFirewallRules();
            setStatus(result.message);
        } catch (error) {
            setStatus(error.message, true);
            alert(error.message);
        } finally {
            setBusy(false);
            renderFirewallRules();
        }
    }

    async function applyRules() {
        if (busy) return;
        setBusy(true);
        setStatus("Applying firewall rules...");
        try {
            const result = await apiRequest("/firewall/apply", { method: "POST" });
            setStatus(result.message);
        } catch (error) {
            setStatus(error.message, true);
            alert(error.message);
        } finally {
            setBusy(false);
            renderFirewallRules();
        }
    }

    async function loadStates() {
        try {
            const params = new URLSearchParams();
            if ($("state-search").value.trim()) params.set("search", $("state-search").value.trim());
            if ($("state-protocol").value) params.set("protocol", $("state-protocol").value);
            const data = await apiRequest(`/firewall/states?${params.toString()}`);
            firewallStates = Array.isArray(data.states) ? data.states : [];
            renderStates();
        } catch (error) {
            stateBody.replaceChildren();
            addCell(stateBody.insertRow(), error.message).colSpan = 7;
            stateCount.textContent = "0";
            setStatus(error.message, true);
        }
    }

    function renderStates() {
        stateBody.replaceChildren();
        stateCount.textContent = String(firewallStates.length);
        if (!firewallStates.length) {
            addCell(stateBody.insertRow(), "No tracked connections found.").colSpan = 7;
            return;
        }
        firewallStates.forEach(state => {
            const row = stateBody.insertRow();
            addCell(row, String(state.protocol).toUpperCase());
            addCell(row, state.source);
            addCell(row, state.sourcePort);
            addCell(row, state.destination);
            addCell(row, state.destinationPort);
            addCell(row, state.state);
            const cell = row.insertCell();
            cell.appendChild(actionButton("Kill", "danger", () => killState(state.id)));
        });
    }

    async function killState(id) {
        if (!confirm("Terminate this connection state?")) return;
        try {
            const result = await apiRequest(`/firewall/states/${encodeURIComponent(id)}`, { method: "DELETE" });
            setStatus(result.message);
            await loadStates();
        } catch (error) {
            setStatus(error.message, true);
            alert(error.message);
        }
    }

    function switchTab(tabName) {
        document.querySelectorAll(".firewall-tab").forEach(button => {
            button.classList.toggle("active", button.dataset.tab === tabName);
        });
        $("rules-panel").hidden = tabName !== "rules";
        $("states-panel").hidden = tabName !== "states";
        if (tabName === "states") {
            loadStates();
            if (!stateTimer) stateTimer = setInterval(loadStates, 5000);
        } else if (stateTimer) {
            clearInterval(stateTimer);
            stateTimer = null;
        }
    }

    $("add-rule-btn").addEventListener("click", openAddModal);
    $("apply-rules-btn").addEventListener("click", applyRules);
    $("close-modal-btn").addEventListener("click", closeModal);
    $("cancel-rule-btn").addEventListener("click", closeModal);
    form.addEventListener("submit", saveRule);
    modal.addEventListener("click", event => { if (event.target === modal) closeModal(); });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && modal.classList.contains("active")) closeModal();
    });
    document.querySelectorAll(".firewall-tab").forEach(button => {
        button.addEventListener("click", () => switchTab(button.dataset.tab));
    });
    $("refresh-states-btn").addEventListener("click", loadStates);
    $("state-search").addEventListener("input", () => {
        clearTimeout(window.netwallStateSearchTimer);
        window.netwallStateSearchTimer = setTimeout(loadStates, 250);
    });
    $("state-protocol").addEventListener("change", loadStates);

    loadFirewallRules();
})();
