# Jaundice Detection API Server

Flask API server for baby jaundice risk assessment using YOLO11 and MediaPipe.

## Setup

1. Install dependencies:
```bash
cd jaundice
pip install -r requirements.txt
```

2. Ensure `yolo11n.pt` is in the parent directory (or current directory):
```bash
# The model file should be at: ../yolo11n.pt or ./yolo11n.pt
```

3. The MediaPipe face landmarker model will be downloaded automatically on first run.

## Running the Server

```bash
python api_server.py
```

The server will start on `http://localhost:5000` by default.

You can configure the host and port using environment variables:
```bash
PORT=5000 HOST=0.0.0.0 python api_server.py
```

## API Endpoints

### GET /health
Health check endpoint.

**Response:**
```json
{
  "status": "healthy",
  "service": "jaundice-detection-api"
}
```

### POST /detect
Detect baby and assess jaundice risk from an image.

**Request Body:**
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
  "message": "Analysis complete",
  "baby_bbox": [x1, y1, x2, y2],
  "face_bbox": [x1, y1, x2, y2],
  "sclera_analysis": {
    "valid": true,
    "risk_band": "Low",
    "b_med": 8.5,
    "message": "Sclera yellowing estimate: Low",
    "pixel_count": 1234,
    "L_mean": 75.2,
    "a_mean": 2.1
  }
}
```

**Risk Bands:**
- `Low`: b* < 12
- `Moderate`: 12 ≤ b* < 18
- `High`: b* ≥ 18

### POST /reset
Reset detector state (clears measurements and frozen results).

**Response:**
```json
{
  "success": true,
  "message": "Detector reset successfully"
}
```

## Mobile App Integration

The mobile app should:
1. Capture frames from the camera
2. Convert to base64
3. Send POST request to `/detect` endpoint
4. Display results to the user

**Example:**
```typescript
const response = await fetch('http://localhost:5000/detect', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    image: base64ImageString,
  }),
});
```

## Configuration

For production, update the API URL in:
- `app.json` → `extra.jaundiceApiUrl`
- Or set `EXPO_PUBLIC_JAUNDICE_API_URL` environment variable

## Notes

- The API processes single images (not video streams)
- Each request resets the detector state
- For real-time video, the mobile app should send frames periodically (e.g., every 2 seconds)
- The API includes CORS headers for cross-origin requests
