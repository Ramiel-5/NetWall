async function loadLogicalInterfaces() {
    const container = document.getElementById("logical-interface-list");
    const assignmentLink = document.getElementById("assignment-link");

    if (!container) return;

    try {
        const response = await fetch("/interfaces/assignments");

        if (!response.ok) {
            throw new Error("Failed to load logical interfaces");
        }

        const data = await response.json();

        container.replaceChildren();

        const assignments = Array.isArray(data.assignments)
            ? data.assignments.filter(item => item.nic)
            : [];

        const currentPath = window.location.pathname;

        // Assignment active state
        if (assignmentLink) {
            assignmentLink.classList.toggle(
                "active",
                currentPath === "/interfaces"
            );
        }

        // Display logical interfaces
        assignments.forEach(item => {
            const link = document.createElement("a");

            link.href = `/interface-config/${encodeURIComponent(item.id)}`;

            link.className = "sidebar-link sidebar-interface-link";

            link.textContent = item.name || item.id;

            // Highlight current interface
            const currentInterfacePath =
                `/interface-config/${encodeURIComponent(item.id)}`;

            if (currentPath === currentInterfacePath) {
                link.classList.add("active");
            }

            container.appendChild(link);
        });

    } catch (error) {
        console.error("Load logical interfaces error:", error);
    }
}

document.addEventListener("DOMContentLoaded", loadLogicalInterfaces);