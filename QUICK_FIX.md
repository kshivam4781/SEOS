# Quick Fix: API Connection Issue

## Problem
The app shows "Network request failed" because it's trying to connect to `localhost:5000`, which doesn't work on physical devices or iOS simulators.

## Solution

### Step 1: Find Your Computer's IP Address

**Windows:**
```bash
ipconfig
```
Look for "IPv4 Address" (usually something like `192.168.1.100`)

**Mac/Linux:**
```bash
ifconfig
# or
ip addr
```
Look for your network interface's IP address (usually `192.168.x.x` or `10.0.x.x`)

### Step 2: Update .env File

Open `.env` and update the API URL:

```env
EXPO_PUBLIC_JAUNDICE_API_URL=http://YOUR_IP_ADDRESS:5000
```

**Example:**
```env
EXPO_PUBLIC_JAUNDICE_API_URL=http://192.168.1.100:5000
```

### Step 3: Make Sure API Server is Running

```bash
cd jaundice
python api_server.py
```

You should see:
```
Starting Jaundice Detection API server on 0.0.0.0:5000
```

### Step 4: Restart Expo App

1. Stop the Expo app (Ctrl+C)
2. Restart: `npm start`
3. Reload the app on your device

### Step 5: Test Connection

1. Open Video Consultation screen
2. Tap "Show Debug" button
3. Tap "Test Connection" button
4. You should see "✅ API test successful"

## For iOS Simulator

If you're using iOS Simulator, `localhost` should work, but make sure:
1. API server is running
2. Firewall allows connections on port 5000

## Troubleshooting

**Still not working?**

1. Check if API server is accessible from your device:
   - Open browser on your device
   - Go to: `http://YOUR_IP:5000/health`
   - Should show: `{"status":"healthy","service":"jaundice-detection-api"}`

2. Check firewall:
   - Windows: Allow Python through firewall
   - Mac: System Preferences > Security > Firewall

3. Check both devices are on same network:
   - Computer and phone must be on same WiFi network

4. Try the debug panel:
   - Tap "Show Debug" to see detailed logs
   - Check what URL is being used
   - Look for error messages
