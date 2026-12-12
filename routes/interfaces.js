const express = require("express");

const router = express.Router();

const {
    getInterfaces,
    readAssignments,
    saveAssignments
} = require("../services/interfaceService");
// -----------------------------------
// RENDER ASSIGNMENT PAGE
// -----------------------------------
router.get("/", async (req, res) => {

    try {
        const assignments = await readAssignments();

        res.render("assignment", {
            activePage: "assignment",
            interfaces: assignments.interfaces.filter(item => item.nic)
        });

    } catch (error) {

        console.error("Render interface page error:", error);

        res.status(500).send("Unable to load interface assignments");
    }

});

// ---------------------------------
// GET PHYSICAL INTERFACES
// ---------------------------------

router.get("/ports", (req, res) => {

    try {

        const interfaces = getInterfaces();

        res.json({
            interfaces
        });

    } catch (error) {

        console.error("Get interfaces error:", error);

        res.status(500).json({
            error: "Unable to retrieve network interfaces"
        });
    }
});

// ---------------------------------
// GET ASSIGNMENTS
// ---------------------------------

router.get("/assignments", async (req, res) => {

    try {

        const data = await readAssignments();

        res.json({
            assignments: data.interfaces
        });

    } catch (error) {

        console.error("Read assignments error:", error);

        res.status(500).json({
            error: "Unable to read interface assignments"
        });
    }
});

// ---------------------------------
// SAVE ASSIGNMENTS
// ---------------------------------

router.put("/assignments", async (req, res) => {

    try {

        const assignments = req.body?.interfaces;

        if (!Array.isArray(assignments)) {

            return res.status(400).json({
                error: "Invalid assignments data"
            });
        }

        await saveAssignments(assignments);

        res.json({
            success: true,
            message: "Interface assignments saved successfully"
        });

    } catch (error) {

        console.error("Save assignments error:", error);

        res.status(error.statusCode || 500).json({
            error: error.message || "Unable to save assignments"
        });
    }
});

module.exports = router;