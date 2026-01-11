"""
Flask API Server for Baby Jaundice Detection
Provides REST API endpoints for the mobile app to use jaundice detection
"""

from flask import Flask, request, jsonify
from flask_cors import CORS
import cv2
import numpy as np
import base64
from PIL import Image
import io
from baby_detector import BabyDetector
import os
from pathlib import Path

app = Flask(__name__)
CORS(app)  # Enable CORS for mobile app

# Initialize detector (singleton)
detector = None

def get_detector():
    """Get or initialize the detector singleton"""
    global detector
    if detector is None:
        # Find model path - check current directory and parent
        model_path = None
        if Path('yolo11n.pt').exists():
            model_path = 'yolo11n.pt'
        elif Path('../yolo11n.pt').exists():
            model_path = '../yolo11n.pt'
        
        detector = BabyDetector(model_path=model_path)
        # Disable freeze for API mode (single image processing)
        detector.freeze_enabled = False
        detector.frozen = False
        detector.frozen_result = None
        detector.measurements.clear()
        detector.collect_start_time = 0.0
    return detector

def base64_to_image(base64_string):
    """Convert base64 string to OpenCV image (BGR format)"""
    try:
        # Remove data URL prefix if present
        if ',' in base64_string:
            base64_string = base64_string.split(',')[1]
        
        # Decode base64
        image_data = base64.b64decode(base64_string)
        
        # Convert to PIL Image
        pil_image = Image.open(io.BytesIO(image_data))
        
        # Handle EXIF orientation
        from PIL import ImageOps
        try:
            pil_image = ImageOps.exif_transpose(pil_image)
        except:
            pass
        
        # Convert to RGB if needed
        if pil_image.mode != 'RGB':
            pil_image = pil_image.convert('RGB')
        
        # Convert to numpy array
        image_np = np.array(pil_image)
        
        # Convert RGB to BGR for OpenCV
        image_bgr = cv2.cvtColor(image_np, cv2.COLOR_RGB2BGR)
        
        return image_bgr
    except Exception as e:
        print(f"Error converting base64 to image: {e}")
        return None

@app.route('/health', methods=['GET'])
def health():
    """Health check endpoint"""
    return jsonify({
        'status': 'healthy',
        'service': 'jaundice-detection-api'
    })

@app.route('/detect', methods=['POST'])
def detect():
    """
    Detect baby and assess jaundice risk from image
    
    Request body:
    {
        "image": "base64_encoded_image_string"
    }
    
    Response:
    {
        "success": true,
        "has_baby": true,
        "baby_confidence": 0.95,
        "sclera_analysis": {
            "valid": true,
            "risk_band": "Low",
            "b_med": 8.5,
            "message": "Sclera yellowing estimate: Low",
            "pixel_count": 1234,
            "L_mean": 75.2,
            "a_mean": 2.1
        },
        "face_bbox": [x1, y1, x2, y2],
        "baby_bbox": [x1, y1, x2, y2],
        "message": "Analysis complete"
    }
    """
    try:
        data = request.get_json()
        
        if not data or 'image' not in data:
            return jsonify({
                'success': False,
                'error': 'Missing image data. Send base64 encoded image in "image" field.'
            }), 400
        
        # Convert base64 to image
        image_bgr = base64_to_image(data['image'])
        
        if image_bgr is None:
            return jsonify({
                'success': False,
                'error': 'Failed to decode image. Ensure image is valid base64 encoded.'
            }), 400
        
        # Get detector
        detector = get_detector()
        
        # Reset detector state for single image processing
        detector.freeze_enabled = False
        detector.frozen = False
        detector.frozen_result = None
        detector.measurements.clear()
        detector.collect_start_time = 0.0
        
        # Process image
        processed_image, result = detector.process_image(image_bgr)
        
        # Prepare response
        response = {
            'success': True,
            'has_baby': result.get('has_baby', False),
            'baby_confidence': result.get('baby_confidence', 0.0),
            'message': result.get('message', 'Analysis complete'),
            'baby_bbox': result.get('baby_bbox'),
            'face_bbox': result.get('face_bbox'),
        }
        
        # Add sclera analysis if available
        sclera_analysis = result.get('sclera_analysis')
        if sclera_analysis:
            response['sclera_analysis'] = {
                'valid': sclera_analysis.get('valid', False),
                'risk_band': sclera_analysis.get('risk_band', 'Uncertain'),
                'b_med': sclera_analysis.get('b_med'),
                'message': sclera_analysis.get('message', ''),
                'pixel_count': sclera_analysis.get('pixel_count', 0),
                'L_mean': sclera_analysis.get('L_mean'),
                'a_mean': sclera_analysis.get('a_mean'),
            }
        else:
            response['sclera_analysis'] = None
        
        # Add debug info if no baby detected
        if not result.get('has_baby'):
            debug_info = result.get('debug_info', {})
            if debug_info:
                response['debug_info'] = {
                    'person_count': debug_info.get('person_count', 0),
                    'max_person_confidence': debug_info.get('max_person_confidence', 0),
                    'confidence_threshold_used': debug_info.get('confidence_threshold_used', 0.15),
                }
        
        return jsonify(response)
        
    except Exception as e:
        print(f"Error in detect endpoint: {e}")
        import traceback
        traceback.print_exc()
        return jsonify({
            'success': False,
            'error': f'Internal server error: {str(e)}'
        }), 500

@app.route('/reset', methods=['POST'])
def reset():
    """Reset detector state"""
    try:
        detector = get_detector()
        detector.frozen = False
        detector.frozen_result = None
        detector.measurements.clear()
        detector.collect_start_time = 0.0
        detector.b_med_history.clear()
        
        return jsonify({
            'success': True,
            'message': 'Detector reset successfully'
        })
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500

if __name__ == '__main__':
    # Get port from environment or use default
    port = int(os.environ.get('PORT', 5000))
    host = os.environ.get('HOST', '0.0.0.0')
    
    print(f"Starting Jaundice Detection API server on {host}:{port}")
    print("Endpoints:")
    print("  GET  /health - Health check")
    print("  POST /detect - Detect baby and assess jaundice risk")
    print("  POST /reset - Reset detector state")
    
    app.run(host=host, port=port, debug=False, threaded=True)
