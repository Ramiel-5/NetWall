document.addEventListener("DOMContentLoaded", () => {
    const form = document.getElementById("interface-config-form");

    if (!form) return;

    const interfaceId = form.dataset.interfaceId;

    // General fields
    const enabledInput = document.getElementById("enabled");
    const descriptionInput = document.getElementById("description");
    const macInput = document.getElementById("mac");
    const mtuInput = document.getElementById("mtu");

    // IPv4 fields
    const ipv4Type = document.getElementById("ipv4Type");
    const ipv4ConfigOptions = document.getElementById("ipv4-config-options");
    const ipv4StaticFields = document.getElementById("static-ipv4-fields");
    const ipv4DhcpInfo = document.getElementById("dhcp-ipv4-info");
    const ipv4Address = document.getElementById("ipv4Address");
    const ipv4Prefix = document.getElementById("ipv4Prefix");

    // IPv6 fields
    const ipv6Type = document.getElementById("ipv6Type");
    const ipv6ConfigOptions = document.getElementById("ipv6-config-options");
    const ipv6StaticFields = document.getElementById("static-ipv6-fields");
    const ipv6DhcpInfo = document.getElementById("dhcp-ipv6-info");
    const ipv6Address = document.getElementById("ipv6Address");
    const ipv6Prefix = document.getElementById("ipv6Prefix");
    const acceptRa = document.getElementById("acceptRa");

    // Actions
    const saveApplyButton = document.getElementById("save-apply-button");
    const status = document.getElementById("interface-config-status");

    // --------------------------------------------------
    // Status message
    // --------------------------------------------------

    function showStatus(message, type = "") {
        status.textContent = message;
        status.className = "status-message";

        if (type) {
            status.classList.add(type);
        }
    }

    // --------------------------------------------------
    // API request
    // --------------------------------------------------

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
            throw new Error("Invalid server response");
        }

        if (!response.ok || data.success === false) {
            throw new Error(data.error || "Request failed");
        }

        return data;
    }

    // --------------------------------------------------
    // IPv4 display
    // --------------------------------------------------

    function updateIPv4Fields() {
        const type = ipv4Type.value;

        ipv4ConfigOptions.hidden = type === "none";
        ipv4StaticFields.hidden = type !== "static";
        ipv4DhcpInfo.hidden = type !== "dhcp";
    }

    // --------------------------------------------------
    // IPv6 display
    // --------------------------------------------------

    function updateIPv6Fields() {
        const type = ipv6Type.value;

        ipv6ConfigOptions.hidden = type === "none";
        ipv6StaticFields.hidden = type !== "static";
        ipv6DhcpInfo.hidden = type !== "dhcp";
    }

    // --------------------------------------------------
    // Load configuration
    // --------------------------------------------------

    async function loadConfiguration() {
        try {
            showStatus("Loading interface configuration...");

            const data = await apiRequest(
                `/interface-config/api/${encodeURIComponent(interfaceId)}`
            );

            const config = data.config;

            if (!config) {
                throw new Error("Configuration not found");
            }

            // General
            enabledInput.checked = config.enabled ?? true;
            descriptionInput.value =
                config.description ?? config.name ?? "";

            macInput.value = config.mac ?? "";
            mtuInput.value = config.mtu ?? 1500;

            // IPv4
            const ipv4 = config.ipv4 || {};

            ipv4Type.value = ipv4.type ?? "none";
            ipv4Address.value = ipv4.address ?? "";
            ipv4Prefix.value = ipv4.prefix ?? "";

            // IPv6
            const ipv6 = config.ipv6 || {};

            ipv6Type.value = ipv6.type ?? "none";
            ipv6Address.value = ipv6.address ?? "";
            ipv6Prefix.value = ipv6.prefix ?? "";
            acceptRa.checked = ipv6.acceptRa === true;

            // Update visibility after loading
            updateIPv4Fields();
            updateIPv6Fields();

            if (config.configured === false) {
                showStatus(
                    "No NetWall configuration file exists for this interface.",
                    "info"
                );
            } else {
                showStatus("");
            }

        } catch (error) {
            console.error("Load configuration error:", error);
            showStatus(error.message, "error");
        }
    }

    // --------------------------------------------------
    // Collect form data
    // --------------------------------------------------

    function getFormData() {
        return {
            enabled: enabledInput.checked,

            description: descriptionInput.value.trim(),

            mac: macInput.value.trim(),

            mtu: Number(mtuInput.value),

            ipv4: {
                type: ipv4Type.value,

                address: ipv4Type.value === "static"
                    ? ipv4Address.value.trim()
                    : "",

                prefix: ipv4Type.value === "static"
                    ? ipv4Prefix.value
                    : ""
            },

            ipv6: {
                type: ipv6Type.value,

                address: ipv6Type.value === "static"
                    ? ipv6Address.value.trim()
                    : "",

                prefix: ipv6Type.value === "static"
                    ? ipv6Prefix.value
                    : "",

                acceptRa: acceptRa.checked
            }
        };
    }

    // --------------------------------------------------
    // Save & Apply
    // --------------------------------------------------

    async function saveAndApply(event) {
        event.preventDefault();

        try {
            saveApplyButton.disabled = true;
            showStatus("Saving and applying configuration...");

            const config = getFormData();

            const data = await apiRequest(
                `/interface-config/api/${encodeURIComponent(interfaceId)}`,
                {
                    method: "PUT",
                    body: JSON.stringify(config)
                }
            );

            showStatus(
                data.message || "Configuration saved and applied successfully.",
                "success"
            );

        } catch (error) {
            console.error("Save configuration error:", error);
            showStatus(error.message, "error");

        } finally {
            saveApplyButton.disabled = false;
        }
    }

    // --------------------------------------------------
    // Event listeners
    // --------------------------------------------------

    ipv4Type.addEventListener("change", updateIPv4Fields);
    ipv6Type.addEventListener("change", updateIPv6Fields);

    form.addEventListener("submit", saveAndApply);

    // --------------------------------------------------
    // Initial load
    // --------------------------------------------------

    updateIPv4Fields();
    updateIPv6Fields();

    loadConfiguration();
});