# Jaundice Detection Integration Setup Guide

This guide explains how to set up and use the jaundice detection feature in the video consultation screen.

## Overview

The jaundice detection system consists of:
1. **Python Flask API Server** (`jaundice/api_server.py`) - Processes images and detects jaundice risk
2. **React Native Mobile App** (`app/video-call.tsx`) - Captures camera frames and displays results

## Prerequisites

1. Python 3.8 or higher
2. Node.js and Expo CLI
3. `yolo11n.pt` model file (already in the main folder)

## Setup Steps

### 1. Install Python Dependencies

```bash
cd jaundice
pip install -r requirements.txt
```

Or use the startup scripts:
- **Windows**: `start_server.bat`
- **Linux/Mac**: `chmod +x start_server.sh && ./start_server.sh`

### 2. Start the API Server

```bash
cd jaundice
python api_server.py
```

The server will start on `http://localhost:5000` by default.

**Verify it's running:**
```bash
curl http://localhost:5000/health
```

You should see:
```json
{"status": "healthy", "service": "jaundice-detection-api"}
```

### 3. Configure Mobile App

The API URL is configured in `.env`:
```
EXPO_PUBLIC_JAUNDICE_API_URL=http://localhost:5000
```

For production, update this to your production API URL.

### 4. Run the Mobile App

```bash
npm start
# or
expo start
```

## How It Works

1. **Video Consultation Screen** (`app/video-call.tsx`):
   - Opens camera view
   - Captures frames every 2 seconds
   - Converts frames to base64
   - Sends to API server

2. **API Server** (`jaundice/api_server.py`):
   - Receives base64 image
   - Uses YOLO11 to detect baby/person
   - Uses MediaPipe to detect face landmarks
   - Analyzes sclera (eye whites) for yellowing
   - Returns risk assessment (Low/Moderate/High)

3. **Results Display**:
   - Shows baby detection confidence
   - Displays risk band with color coding:
     - 🟢 Low (green)
     - 🟡 Moderate (orange)
     - 🔴 High (red)
   - Shows b* value (yellowing measurement)
   - Includes medical disclaimer

## API Endpoints

### POST /detect
Analyze an image for jaundice risk.

**Request:**
```json
{
  "image": "base64_encoded_image_string"
}
```

**Response:**
```json
{
  "success": true,
  "has_baby": true,
  "baby_confidence": 0.95,
  "sclera_analysis": {
    "valid": true,
    "risk_band": "Low",
    "b_med": 8.5,
    "message": "Sclera yellowing estimate: Low"
  }
}
```

## Troubleshooting

### API Server Issues

1. **Model not found:**
   - Ensure `yolo11n.pt` is in the main folder (parent of `jaundice/`)
   - Or in the `jaundice/` folder

2. **Port already in use:**
   - Change port: `PORT=5001 python api_server.py`
   - Update `.env` with new port

3. **MediaPipe model download:**
   - First run will download `face_landmarker.task` automatically
   - Ensure internet connection

### Mobile App Issues

1. **Cannot connect to API:**
   - Check API server is running
   - For physical device, use your computer's IP: `http://192.168.x.x:5000`
   - Update `.env` with correct IP

2. **Camera not working:**
   - Check camera permissions
   - Ensure `expo-camera` is properly installed

3. **No detection results:**
   - Ensure baby's face is clearly visible
   - Good lighting is important
   - Eyes should be open and visible

## Production Deployment

1. **API Server:**
   - Deploy to cloud (AWS, Heroku, etc.)
   - Use production WSGI server (gunicorn, uWSGI)
   - Set up proper CORS for your domain

2. **Mobile App:**
   - Update `EXPO_PUBLIC_JAUNDICE_API_URL` to production URL
   - Rebuild app with new configuration

## Medical Disclaimer

⚠️ **Important:** This is a screening tool, not a medical diagnosis. Always confirm results with professional medical testing (TcB/TSB measurements).

## Files Created/Modified

- `jaundice/api_server.py` - Flask API server
- `jaundice/requirements.txt` - Python dependencies
- `jaundice/README.md` - API documentation
- `app/video-call.tsx` - Updated with jaundice detection
- `app.json` - Added API URL configuration
- `.env` - Added API URL environment variable
