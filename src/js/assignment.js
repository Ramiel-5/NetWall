document.addEventListener("DOMContentLoaded", () => {
    const rows = document.getElementById("assignment-rows");
    const addButton = document.getElementById("add-button");
    const saveButton = document.getElementById("save-button");
    const status = document.getElementById("status");

    let physicalInterfaces = [];
    let logicalInterfaces = [];

    async function apiRequest(url, options = {}) {
        const response = await fetch(url, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...(options.headers || {})
            }
        });

        const data = await response.json();

        if (!response.ok) {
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

    async function loadPhysicalInterfaces() {
        const data = await apiRequest("/interfaces/ports");

        physicalInterfaces = data.interfaces || [];

        if (!Array.isArray(physicalInterfaces)) {
            throw new Error("Invalid physical interfaces data");
        }
    }

    async function loadAssignments() {
        const data = await apiRequest("/interfaces/assignments");

        logicalInterfaces = Array.isArray(data.assignments)
            ? data.assignments.map((item, index) => ({
                id: `LI${index + 1}`,
                role: item.role || "",
                nic: item.nic || ""
            }))
            : [];

        if (logicalInterfaces.length > physicalInterfaces.length) {
            throw new Error(
                "Logical interfaces exceed available physical interfaces"
            );
        }

        renderAssignments();
    }

    function updateInterfaceIds() {
        logicalInterfaces = logicalInterfaces.map((item, index) => ({
            ...item,
            id: `LI${index + 1}`
        }));
    }

    function createRoleSelect(item, index) {
        const select = document.createElement("select");
        select.className = "role-select";

        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = "-- Select Role --";
        select.appendChild(placeholder);

        ["WAN", "LAN", "OPT"].forEach(role => {
            const option = document.createElement("option");
            option.value = role;
            option.textContent = role;
            select.appendChild(option);
        });

        select.value = item.role;

        select.addEventListener("change", () => {
            logicalInterfaces[index].role = select.value;
            showStatus();
        });

        return select;
    }

    function createPortSelect(item, index) {
        const select = document.createElement("select");
        select.className = "interface-select";

        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = "-- Select Network Port --";
        select.appendChild(placeholder);

        physicalInterfaces.forEach(nic => {
            const option = document.createElement("option");
            option.value = nic;
            option.textContent = nic;
            select.appendChild(option);
        });

        select.value = item.nic;

        select.addEventListener("change", () => {
            logicalInterfaces[index].nic = select.value;
            showStatus();
        });

        return select;
    }

    function renderAssignments() {
        rows.innerHTML = "";

        logicalInterfaces.forEach((item, index) => {
            const tr = document.createElement("tr");

            const interfaceCell = document.createElement("td");
            interfaceCell.textContent = item.id;

            const roleCell = document.createElement("td");
            roleCell.appendChild(createRoleSelect(item, index));

            const portCell = document.createElement("td");
            portCell.appendChild(createPortSelect(item, index));

            const actionCell = document.createElement("td");

            if (index > 0) {
                const deleteButton = document.createElement("button");

                deleteButton.type = "button";
                deleteButton.textContent = "Delete";
                deleteButton.className = "danger-button";

                deleteButton.addEventListener("click", () => {
                    logicalInterfaces.splice(index, 1);

                    updateInterfaceIds();
                    renderAssignments();

                    showStatus("Interface removed.", "success");
                });

                actionCell.appendChild(deleteButton);
            }

            tr.appendChild(interfaceCell);
            tr.appendChild(roleCell);
            tr.appendChild(portCell);
            tr.appendChild(actionCell);

            rows.appendChild(tr);
        });

        updateAddButton();
    }

    function updateAddButton() {
        addButton.disabled =
            logicalInterfaces.length >= physicalInterfaces.length;
    }

    addButton.addEventListener("click", () => {
        if (logicalInterfaces.length >= physicalInterfaces.length) {
            showStatus(
                "Maximum number of logical interfaces reached.",
                "error"
            );
            return;
        }

        logicalInterfaces.push({
            id: `LI${logicalInterfaces.length + 1}`,
            role: "OPT",
            nic: ""
        });

        renderAssignments();
        showStatus("New interface added.", "success");
    });

    saveButton.addEventListener("click", async () => {
        try {
            showStatus("Saving assignments...");
            saveButton.disabled = true;

            const assignments = logicalInterfaces.map((item, index) => ({
                id: `LI${index + 1}`,
                role: item.role,
                nic: item.nic
            }));

            const result = await apiRequest("/interfaces/assignments", {
                method: "PUT",
                body: JSON.stringify({
                    interfaces: assignments
                })
            });

            logicalInterfaces = result.assignments;

            renderAssignments();

            showStatus(
                "Interface assignments saved successfully.",
                "success"
            );
        } catch (error) {
            showStatus(error.message, "error");
        } finally {
            saveButton.disabled = false;
        }
    });

    async function initialize() {
        try {
            addButton.disabled = true;
            saveButton.disabled = true;

            showStatus("Loading interfaces...");

            await loadPhysicalInterfaces();
            await loadAssignments();

            showStatus("Interfaces loaded successfully.", "success");
        } catch (error) {
            showStatus(error.message, "error");
        } finally {
            saveButton.disabled = false;
            updateAddButton();
        }
    }

    initialize();
});