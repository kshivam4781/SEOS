@echo off
REM Start the Jaundice Detection API Server (Windows)

echo Starting Jaundice Detection API Server...
echo Make sure yolo11n.pt is in the parent directory or current directory
echo.

REM Check if Python is available
python --version >nul 2>&1
if errorlevel 1 (
    echo Error: Python not found. Please install Python 3.8 or higher.
    exit /b 1
)

REM Check if virtual environment exists, create if not
if not exist "venv" (
    echo Creating virtual environment...
    python -m venv venv
)

REM Activate virtual environment
call venv\Scripts\activate.bat

REM Install dependencies
echo Installing dependencies...
pip install -r requirements.txt

REM Start server
echo.
echo Starting server on http://localhost:5000
echo Press Ctrl+C to stop
echo.
python api_server.py
