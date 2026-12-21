document.addEventListener("DOMContentLoaded", () => {
    const form = document.getElementById("interface-config-form");
    const tabs = document.querySelectorAll(".interface-tab");

    if (!form) return;

    // ==========================================
    // ELEMENTS
    // ==========================================

    const applyButton = document.getElementById("apply-button");

    const confirmModal = document.getElementById("apply-confirm-modal");
    const cancelApplyButton = document.getElementById("cancel-apply-button");
    const confirmApplyButton = document.getElementById("confirm-apply-button");

    const resultModal = document.getElementById("apply-result-modal");
    const countdownElement = document.getElementById("apply-countdown");
    const rejectApplyButton = document.getElementById("reject-apply-button");
    const keepApplyButton = document.getElementById("keep-apply-button");

    const statusElement = document.getElementById("interface-config-status");

    const dnsList = document.getElementById("dns-list");
    const addDnsButton = document.getElementById("add-dns-button");

    // ==========================================
    // FORM FIELDS
    // ==========================================

    const fields = {
        enabled: document.getElementById("enabled"),
        description: document.getElementById("description"),
        macAddress: document.getElementById("macAddress"),
        mtu: document.getElementById("mtu"),

        ipv4Type: document.getElementById("ipv4Type"),
        ipv4Address: document.getElementById("ipv4Address"),
        ipv4Prefix: document.getElementById("ipv4Prefix"),
        ipv4Gateway: document.getElementById("ipv4Gateway"),

        ipv6Type: document.getElementById("ipv6Type"),
        ipv6Address: document.getElementById("ipv6Address"),
        ipv6Prefix: document.getElementById("ipv6Prefix"),
        ipv6Gateway: document.getElementById("ipv6Gateway"),
        acceptRa: document.getElementById("acceptRa")
    };

    // ==========================================
    // STATE
    // ==========================================

    let currentInterface = form.dataset.interfaceName || "";
    let isDirty = false;
    let applying = false;
    let pendingConfirmation = false;

    let countdownTimer = null;
    let remainingSeconds = 120;

    // ==========================================
    // API HELPER
    // ==========================================

    async function api(url, options = {}) {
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
            throw new Error(
                `Invalid server response (${response.status}).`
            );
        }

        if (!response.ok || data.success === false) {
            throw new Error(
                data.message ||
                data.error ||
                `Request failed (${response.status})`
            );
        }

        return data;
    }

    // ==========================================
    // STATUS
    // ==========================================

    function setStatus(message, type = "info") {
        if (!statusElement) return;

        statusElement.textContent = message;
        statusElement.className =
            `interface-settings-status ${type}`;
    }

    // ==========================================
    // MODAL
    // ==========================================

    function showModal(modal) {
        if (!modal) return;

        modal.hidden = false;
        modal.classList.add("active");
    }

    function hideModal(modal) {
        if (!modal) return;

        modal.hidden = true;
        modal.classList.remove("active");
    }

    // ==========================================
    // FIELD VISIBILITY
    // ==========================================

    function updateIPv4Fields() {
        const container = document.getElementById(
            "static-ipv4-fields"
        );

        if (container) {
            container.hidden = fields.ipv4Type?.value !== "static";
        }
    }

    function updateIPv6Fields() {
        const container = document.getElementById(
            "static-ipv6-fields"
        );

        if (container) {
            container.hidden = fields.ipv6Type?.value !== "static";
        }
    }

    // ==========================================
    // DNS MANAGEMENT
    // ==========================================

    function createDnsRow(address = "") {
        const row = document.createElement("div");
        row.className = "dns-row";

        const input = document.createElement("input");
        input.type = "text";
        input.name = "dnsAddresses";
        input.className = "dns-address";
        input.placeholder = "1.1.1.1 or 2606:4700:4700::1111";
        input.value = address;

        const removeButton = document.createElement("button");
        removeButton.type = "button";
        removeButton.className = "dns-remove-button";
        removeButton.dataset.removeDns = "";
        removeButton.textContent = "Remove";

        row.appendChild(input);
        row.appendChild(removeButton);

        return row;
    }

    function populateDns(addresses = []) {
        if (!dnsList) return;

        dnsList.replaceChildren();

        const validAddresses = Array.isArray(addresses)
            ? addresses
            : [];

        if (validAddresses.length === 0) {
            dnsList.appendChild(createDnsRow());
            return;
        }

        validAddresses.forEach(address => {
            dnsList.appendChild(createDnsRow(address));
        });
    }

    function getDnsAddresses() {
        if (!dnsList) return [];

        return Array.from(
            dnsList.querySelectorAll(".dns-address")
        )
            .map(input => input.value.trim())
            .filter(Boolean);
    }

    addDnsButton?.addEventListener("click", () => {
        if (!dnsList) return;

        dnsList.appendChild(createDnsRow());

        isDirty = true;

        const inputs = dnsList.querySelectorAll(".dns-address");
        inputs[inputs.length - 1]?.focus();
    });

    dnsList?.addEventListener("click", event => {
        const removeButton = event.target.closest("[data-remove-dns]");

        if (!removeButton) return;

        const rows = dnsList.querySelectorAll(".dns-row");

        if (rows.length <= 1) {
            const input = rows[0]?.querySelector(".dns-address");

            if (input) {
                input.value = "";
            }
        } else {
            removeButton.closest(".dns-row")?.remove();
        }

        isDirty = true;
    });

    // ==========================================
    // POPULATE FORM
    // ==========================================

    function setValue(element, value) {
        if (!element) return;

        if (element.type === "checkbox") {
            element.checked = Boolean(value);
        } else {
            element.value = value ?? "";
        }
    }

    function populateForm(name, config) {
        if (!config) {
            throw new Error("Interface configuration is missing.");
        }

        const ipv4 = config.ipv4 || {};
        const ipv6 = config.ipv6 || {};
        const dns = config.dns || {};

        setValue(fields.enabled, config.enabled);
        setValue(fields.description, config.description);
        setValue(fields.macAddress, config.macAddress);
        setValue(fields.mtu, config.mtu ?? 1500);

        setValue(fields.ipv4Type, ipv4.type || "none");
        setValue(fields.ipv4Address, ipv4.address);
        setValue(fields.ipv4Prefix, ipv4.prefix ?? 24);
        setValue(fields.ipv4Gateway, ipv4.gateway);

        setValue(fields.ipv6Type, ipv6.type || "none");
        setValue(fields.ipv6Address, ipv6.address);
        setValue(fields.ipv6Prefix, ipv6.prefix ?? 64);
        setValue(fields.ipv6Gateway, ipv6.gateway);
        setValue(fields.acceptRa, ipv6.acceptRa);

        // Populate DNS
        populateDns(dns.addresses || []);

        currentInterface = name;
        form.dataset.interfaceName = name;

        const wrapper = document.getElementById(
            "interface-configuration"
        );

        if (wrapper) {
            wrapper.dataset.interfaceName = name;
        }

        const heading = document.getElementById(
            "selected-interface-name"
        );

        if (heading) {
            heading.textContent = name;
        }

        const confirmName = document.getElementById(
            "confirm-interface-name"
        );

        if (confirmName) {
            confirmName.textContent = name;
        }

        tabs.forEach(tab => {
            const selected =
                tab.dataset.interfaceName === name;

            tab.classList.toggle("active", selected);
            tab.setAttribute("aria-pressed", String(selected));
        });

        updateIPv4Fields();
        updateIPv6Fields();

        isDirty = false;
    }

    // ==========================================
    // LOAD INTERFACE
    // ==========================================

    async function loadInterface(name) {
        if (!name || applying || pendingConfirmation) return;

        try {
            setStatus(`Loading ${name}...`);

            const data = await api(
                `/interfaces/api/${encodeURIComponent(name)}`
            );

            populateForm(name, data.config);

            setStatus(`${name} configuration loaded.`, "success");

        } catch (error) {
            console.error("Load interface failed:", error);
            setStatus(error.message, "error");
        }
    }

    // ==========================================
    // INTERFACE TABS
    // ==========================================

    tabs.forEach(tab => {
        tab.addEventListener("click", async () => {
            const name = tab.dataset.interfaceName;

            if (!name || name === currentInterface) return;
            if (applying || pendingConfirmation) return;

            if (isDirty) {
                const confirmed = window.confirm(
                    "You have unsaved changes. Discard them and switch interface?"
                );

                if (!confirmed) return;
            }

            await loadInterface(name);
        });
    });

    // ==========================================
    // TRACK CHANGES
    // ==========================================

    form.addEventListener("input", () => {
        isDirty = true;
    });

    form.addEventListener("change", () => {
        isDirty = true;

        updateIPv4Fields();
        updateIPv6Fields();
    });

    // ==========================================
    // BUILD CONFIGURATION
    // ==========================================

    function buildPayload() {
        return {
            enabled: fields.enabled?.checked ?? true,

            description: fields.description?.value.trim() || "",

            macAddress: fields.macAddress?.value.trim() || "",

            mtu: Number(fields.mtu?.value || 1500),

            ipv4: {
                type: fields.ipv4Type?.value || "none",
                address: fields.ipv4Address?.value.trim() || "",
                prefix: Number(fields.ipv4Prefix?.value || 24),
                gateway: fields.ipv4Gateway?.value.trim() || ""
            },

            ipv6: {
                type: fields.ipv6Type?.value || "none",
                address: fields.ipv6Address?.value.trim() || "",
                prefix: Number(fields.ipv6Prefix?.value || 64),
                gateway: fields.ipv6Gateway?.value.trim() || "",
                acceptRa: fields.acceptRa?.checked ?? false
            },

            // DNS configuration
            dns: {
                addresses: getDnsAddresses()
            }
        };
    }

    // ==========================================
    // APPLY BUTTON
    // ==========================================

    applyButton?.addEventListener("click", () => {
        if (!currentInterface) {
            setStatus("No interface selected.", "error");
            return;
        }

        if (applying || pendingConfirmation) return;

        const confirmName = document.getElementById(
            "confirm-interface-name"
        );

        if (confirmName) {
            confirmName.textContent = currentInterface;
        }

        showModal(confirmModal);
    });

    cancelApplyButton?.addEventListener("click", () => {
        hideModal(confirmModal);
    });

    // ==========================================
    // SAVE AND APPLY
    // ==========================================

    confirmApplyButton?.addEventListener("click", async () => {
        if (!currentInterface || applying || pendingConfirmation) return;

        applying = true;
        confirmApplyButton.disabled = true;

        const interfaceName = currentInterface;

        try {
            hideModal(confirmModal);

            setStatus(`Saving ${interfaceName} configuration...`);

            // 1. Save pending configuration

            const payload = buildPayload();

            await api(
                `/interfaces/api/${encodeURIComponent(interfaceName)}`,
                {
                    method: "PUT",
                    body: JSON.stringify(payload)
                }
            );

            // 2. Apply Netplan

            setStatus("Applying Netplan configuration...");

            const result = await api(
                `/interfaces/api/${encodeURIComponent(interfaceName)}/apply`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        confirmed: true
                    })
                }
            );

            isDirty = false;

            const applyResult = result.result || result;

            if (applyResult.pendingConfirmation) {
                pendingConfirmation = true;

                remainingSeconds = Number(
                    applyResult.timeout || 120
                );

                showApplyResult();

                setStatus(
                    "Network configuration applied. Confirm before timeout."
                );
            } else {
                setStatus(
                    `${interfaceName} configuration applied successfully.`,
                    "success"
                );
            }

        } catch (error) {
            console.error("Apply failed:", error);

            setStatus(`Apply failed: ${error.message}`, "error");

        } finally {
            applying = false;
            confirmApplyButton.disabled = false;
        }
    });

    // ==========================================
    // APPLY RESULT
    // ==========================================

    function showApplyResult() {
        showModal(resultModal);

        updateCountdown();

        clearInterval(countdownTimer);

        countdownTimer = setInterval(() => {
            remainingSeconds--;

            updateCountdown();

            if (remainingSeconds <= 0) {
                clearInterval(countdownTimer);
                pendingConfirmation = false;

                hideModal(resultModal);

                setStatus(
                    "Confirmation time expired. Network rollback should have been triggered.",
                    "error"
                );
            }
        }, 1000);
    }

    function updateCountdown() {
        if (!countdownElement) return;

        countdownElement.textContent = Math.max(
            0,
            remainingSeconds
        );
    }

    // ==========================================
    // KEEP CONFIGURATION
    // ==========================================

    keepApplyButton?.addEventListener("click", async () => {
        if (!pendingConfirmation) return;

        try {
            keepApplyButton.disabled = true;

            await api("/interfaces/api/apply/confirm", {
                method: "POST",
                body: JSON.stringify({})
            });

            clearInterval(countdownTimer);

            pendingConfirmation = false;

            hideModal(resultModal);

            setStatus(
                "Network configuration confirmed.",
                "success"
            );

        } catch (error) {
            console.error("Confirmation failed:", error);

            setStatus(
                `Confirmation failed: ${error.message}`,
                "error"
            );

        } finally {
            keepApplyButton.disabled = false;
        }
    });

    // ==========================================
    // REJECT CONFIGURATION
    // ==========================================

    rejectApplyButton?.addEventListener("click", async () => {
        if (!pendingConfirmation) return;

        try {
            rejectApplyButton.disabled = true;

            await api("/interfaces/api/apply/reject", {
                method: "POST",
                body: JSON.stringify({})
            });

            clearInterval(countdownTimer);

            pendingConfirmation = false;

            hideModal(resultModal);

            setStatus(
                "Network configuration rolled back.",
                "success"
            );

        } catch (error) {
            console.error("Rollback failed:", error);

            setStatus(
                `Rollback failed: ${error.message}`,
                "error"
            );

        } finally {
            rejectApplyButton.disabled = false;
        }
    });

    // ==========================================
    // CHECK APPLY STATUS
    // ==========================================

    async function checkApplyStatus() {
        try {
            const data = await api(
                "/interfaces/api/apply/status"
            );

            const status = data.status;

            if (status?.pending) {
                pendingConfirmation = true;

                remainingSeconds = Number(
                    status.remaining ?? status.timeout ?? 120
                );

                showApplyResult();

                setStatus(
                    "A network configuration is waiting for confirmation."
                );
            }

        } catch (error) {
            console.error(
                "Could not check apply status:",
                error
            );
        }
    }

    // ==========================================
    // INITIALIZATION
    // ==========================================

    updateIPv4Fields();
    updateIPv6Fields();

    checkApplyStatus();
});