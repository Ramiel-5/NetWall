document.addEventListener("DOMContentLoaded", () => {
    const form = document.getElementById("capture-form");

    const startButton = document.getElementById("start-button");
    const stopButton = document.getElementById("stop-button");

    const statusIndicator = document.getElementById("status-indicator");
    const statusText = document.getElementById("status-text");

    const interfaceText = document.getElementById("capture-interface");
    const packetCount = document.getElementById("packet-count");
    const fileSize = document.getElementById("file-size");

    const message = document.getElementById("capture-message");
    const downloadLink = document.getElementById("download-link");

    let pollingTimer = null;

    async function api(url, options = {}) {
        const response = await fetch(url, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...(options.headers || {})
            }
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || "Request failed.");
        }

        return data;
    }

    function formatBytes(bytes) {
        if (!bytes) return "0 B";

        const units = ["B", "KB", "MB", "GB"];
        const index = Math.floor(Math.log(bytes) / Math.log(1024));

        return `${(bytes / Math.pow(1024, index)).toFixed(2)} ${units[index]}`;
    }

    function setRunning(running) {
        statusIndicator.classList.toggle("running", running);
        statusIndicator.classList.toggle("stopped", !running);

        statusText.textContent = running ? "Capturing" : "Stopped";

        startButton.disabled = running;
        stopButton.disabled = !running;

        form.querySelectorAll("input, select").forEach(element => {
            element.disabled = running;
        });
    }

    function showMessage(text, type = "info") {
        message.textContent = text;
        message.className = `pcap-message ${type}`;
    }

    async function refreshStatus() {
        try {
            const data = await api("/packet-capture/status");
            const status = data.status;

            setRunning(status.running);

            if (status.interface) {
                interfaceText.textContent = status.interface;
            }

            packetCount.textContent = status.packetCount || 0;
            fileSize.textContent = formatBytes(status.fileSize || 0);

            if (status.id && !status.running) {
                downloadLink.href =
                    `/packet-capture/download/${encodeURIComponent(status.id)}`;

                downloadLink.hidden = false;
            }

            if (!status.running && pollingTimer) {
                clearInterval(pollingTimer);
                pollingTimer = null;
            }
        } catch (error) {
            showMessage(error.message, "error");
        }
    }

    form.addEventListener("submit", async event => {
        event.preventDefault();

        try {
            downloadLink.hidden = true;
            showMessage("Starting packet capture...");

            const formData = new FormData(form);
            const options = Object.fromEntries(formData.entries());

            options.packetCount = Number(options.packetCount);
            options.snapLength = Number(options.snapLength);

            const data = await api("/packet-capture/start", {
                method: "POST",
                body: JSON.stringify(options)
            });

            interfaceText.textContent = data.capture.interface;
            packetCount.textContent = "0";
            fileSize.textContent = "0 B";

            setRunning(true);
            showMessage("Packet capture started successfully.", "success");

            if (pollingTimer) {
                clearInterval(pollingTimer);
            }

            pollingTimer = setInterval(refreshStatus, 1000);

        } catch (error) {
            showMessage(error.message, "error");
        }
    });

    stopButton.addEventListener("click", async () => {
        try {
            stopButton.disabled = true;
            showMessage("Stopping packet capture...");

            const data = await api("/packet-capture/stop", {
                method: "POST",
                body: JSON.stringify({})
            });

            setRunning(false);

            packetCount.textContent = data.capture.packetCount || 0;
            fileSize.textContent = formatBytes(data.capture.fileSize || 0);

            downloadLink.href =
                `/packet-capture/download/${encodeURIComponent(data.capture.id)}`;

            downloadLink.hidden = false;

            showMessage("Packet capture stopped.", "success");

            if (pollingTimer) {
                clearInterval(pollingTimer);
                pollingTimer = null;
            }

        } catch (error) {
            showMessage(error.message, "error");
            await refreshStatus();
        }
    });

    refreshStatus();
});