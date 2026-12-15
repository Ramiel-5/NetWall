"use strict";

const express = require("express");
const router = express.Router();

const packetCaptureService = require("../services/packetCaptureService");

router.get("/", async (req, res) => {
    try {
        const interfaces =
            packetCaptureService.getAvailableInterfaces();

        res.render("packet-capture", {
            title: "Packet Capture - NetWall",
            activePage: "packet-capture",
            interfaces
        });
    } catch (error) {
        res.status(500).send(error.message);
    }
});

router.get("/interfaces", (req, res) => {
    try {
        res.json({
            success: true,
            interfaces: packetCaptureService.getAvailableInterfaces()
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

router.post("/start", async (req, res) => {
    try {
        const result = await packetCaptureService.startCapture(req.body);

        res.json({
            success: true,
            capture: result
        });
    } catch (error) {
        res.status(400).json({
            success: false,
            message: error.message
        });
    }
});

router.post("/stop", async (req, res) => {
    try {
        const result = await packetCaptureService.stopCapture();

        res.json({
            success: true,
            capture: result
        });
    } catch (error) {
        res.status(400).json({
            success: false,
            message: error.message
        });
    }
});

router.get("/status", async (req, res) => {
    try {
        const status = await packetCaptureService.getCaptureStatus();

        res.json({
            success: true,
            status
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

router.get("/download/:id", async (req, res) => {
    try {
        const file = await packetCaptureService.getCaptureFile(
            req.params.id
        );

        res.download(file.filePath, file.fileName);
    } catch (error) {
        res.status(404).json({
            success: false,
            message: error.message
        });
    }
});

module.exports = router;