document.addEventListener("DOMContentLoaded", () => {

    const rows = document.getElementById("assignment-rows");
    const addButton = document.getElementById("add-button");
    const saveButton = document.getElementById("save-button");
    const status = document.getElementById("status");

    let physicalInterfaces = [];
    let logicalInterfaces = [];

    // ---------------------------------
    // API REQUEST
    // ---------------------------------

    async function apiRequest(url, options = {}) {

        const response = await fetch(url, {
            headers: {
                "Content-Type": "application/json"
            },
            ...options
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || "Request failed");
        }

        return data;
    }

    // ---------------------------------
    // STATUS
    // ---------------------------------

    function showStatus(message, type = "") {

        status.textContent = message;
        status.className = "status";

        if (type) {
            status.classList.add(type);
        }
    }

    // ---------------------------------
    // LOAD PHYSICAL INTERFACES
    // ---------------------------------

    async function loadPhysicalInterfaces() {

        const data = await apiRequest("/interfaces/ports");

        physicalInterfaces = data.interfaces || [];

        if (!Array.isArray(physicalInterfaces)) {
            throw new Error("Invalid physical interfaces data");
        }
    }

    // ---------------------------------
    // LOAD LOGICAL INTERFACES
    // ---------------------------------

    async function loadAssignments() {

        const data = await apiRequest("/interfaces/assignments");

        logicalInterfaces = Array.isArray(data.assignments)
            ? data.assignments
            : [];

        logicalInterfaces = logicalInterfaces.map((item, index) => ({
            id: `LI${index + 1}`,
            nic: item.nic || ""
        }));

        if (logicalInterfaces.length > physicalInterfaces.length) {
            throw new Error(
                "Logical interfaces exceed available physical interfaces"
            );
        }

        renderAssignments();
    }

    // ---------------------------------
    // RENDER
    // ---------------------------------

    function renderAssignments() {

        rows.innerHTML = "";

        logicalInterfaces.forEach((item, index) => {

            const tr = document.createElement("tr");

            // Logical Interface
            const interfaceCell = document.createElement("td");

            interfaceCell.textContent = `LI${index + 1}`;

            // Physical Interface
            const portCell = document.createElement("td");

            const select = document.createElement("select");

            select.className = "interface-select";

            const placeholder = document.createElement("option");

            placeholder.value = "";
            placeholder.textContent = "-- Select Network Port --";

            select.appendChild(placeholder);

            // Always display ALL physical interfaces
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

            portCell.appendChild(select);

            // Action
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
            tr.appendChild(portCell);
            tr.appendChild(actionCell);

            rows.appendChild(tr);
        });

        updateAddButton();
    }

    // ---------------------------------
    // UPDATE INTERFACE IDS
    // ---------------------------------

    function updateInterfaceIds() {

        logicalInterfaces = logicalInterfaces.map((item, index) => ({
            id: `LI${index + 1}`,
            nic: item.nic
        }));
    }

    // ---------------------------------
    // ADD BUTTON VALIDATION
    // ---------------------------------

    function updateAddButton() {

        const maxInterfaces = physicalInterfaces.length;

        const currentInterfaces = logicalInterfaces.length;

        addButton.disabled = currentInterfaces >= maxInterfaces;

    }

    // ---------------------------------
    // ADD INTERFACE
    // ---------------------------------

    addButton.addEventListener("click", () => {

        if (logicalInterfaces.length >= physicalInterfaces.length) {

            showStatus(
                "Maximum number of logical interfaces reached.",
                "error"
            );

            updateAddButton();

            return;
        }

        logicalInterfaces.push({
            id: `LI${logicalInterfaces.length + 1}`,
            nic: ""
        });

        renderAssignments();

        showStatus("New interface added.", "success");
    });

    // ---------------------------------
    // SAVE ASSIGNMENTS
    // ---------------------------------

    saveButton.addEventListener("click", async () => {

        try {

            showStatus("Saving assignments...");

            saveButton.disabled = true;

            const assignments = logicalInterfaces.map((item, index) => ({
                id: `LI${index + 1}`,
                nic: item.nic
            }));

            await apiRequest("/interfaces/assignments", {
                method: "PUT",
                body: JSON.stringify({
                    interfaces: assignments
                })
            });

            logicalInterfaces = assignments;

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

    // ---------------------------------
    // INITIALIZE
    // ---------------------------------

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