"""
Baby Detection Tool with Jaundice Risk Assessment
Detects babies using YOLO11 and analyzes sclera for jaundice risk using MediaPipe Face Landmarker.
"""

import cv2  # type: ignore
import numpy as np
from ultralytics import YOLO  # type: ignore
from mediapipe.tasks import python  # type: ignore
from mediapipe.tasks.python import vision  # type: ignore
from mediapipe.tasks.python.vision.core import image as mp_image  # type: ignore
from pathlib import Path
import argparse
import time
from typing import Optional, Tuple, List, Dict
from collections import deque
import threading
import queue
import json
import os
from dataclasses import dataclass, asdict
from enum import Enum


class BabyDetector:
    def __init__(self, model_path=None):
        """
        Initialize the Baby Detector with YOLO11 and MediaPipe Face Landmarker.
        
        Args:
            model_path: Path to custom YOLO model. If None, uses pre-trained YOLO11.
        """
        # Initialize YOLO model
        if model_path and Path(model_path).exists():
            self.model = YOLO(model_path)
        else:
            self.model = YOLO('yolo11n.pt')
        
        # COCO class IDs: 0 = person
        self.person_class_id = 0
        
        # YOLO detection parameters
        self.conf_thres = 0.50
        self.iou_nms = 0.45
        self.input_size = 640
        
        # Initialize MediaPipe Face Landmarker
        # Check if model exists, download if not
        model_path = Path('face_landmarker.task')
        if not model_path.exists():
            print("Downloading MediaPipe Face Landmarker model...")
            import urllib.request
            url = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
            urllib.request.urlretrieve(url, str(model_path))
            print("Model downloaded successfully!")
        
        base_options = python.BaseOptions(model_asset_path=str(model_path))
        
        # Face Landmarker for VIDEO mode (real-time)
        options_video = vision.FaceLandmarkerOptions(
            base_options=base_options,
            output_face_blendshapes=False,
            output_facial_transformation_matrixes=False,
            num_faces=1,
            min_face_detection_confidence=0.50,
            min_face_presence_confidence=0.50,
            min_tracking_confidence=0.50,
            running_mode=vision.RunningMode.VIDEO
        )
        self.face_landmarker = vision.FaceLandmarker.create_from_options(options_video)
        
        # Face Landmarker for IMAGE mode (single images)
        options_image = vision.FaceLandmarkerOptions(
            base_options=base_options,
            output_face_blendshapes=False,
            output_facial_transformation_matrixes=False,
            num_faces=1,
            min_face_detection_confidence=0.50,
            min_face_presence_confidence=0.50,
            min_tracking_confidence=0.50,
            running_mode=vision.RunningMode.IMAGE
        )
        self.face_landmarker_image = vision.FaceLandmarker.create_from_options(options_image)
        
        # Stability gate parameters (reduced from 12 to 8 for faster detection)
        self.stability_frames_required = 8
        self.iou_threshold = 0.85
        self.center_movement_threshold = 0.03  # 3% of bbox diagonal
        self.baby_conf_threshold = 0.60
        self.cooldown_seconds = 1.0
        
        # Face Landmarker run frequency
        self.face_landmarker_fps_stable = 5  # 5 FPS during stable
        self.face_landmarker_fps_retry = 2  # 2 FPS when face not found
        self.frame_interval_stable = 200  # ms between runs during stable
        self.frame_interval_retry = 500  # ms between runs when retrying
        
        # Tracking state
        self.prev_bbox = None
        self.stability_history = deque(maxlen=self.stability_frames_required)
        self.last_analysis_time = 0
        self.last_face_landmarker_time = 0
        self.face_found = False
        self.b_med_history = deque(maxlen=15)  # Last 15 b_med values for smoothing (increased for stability)
        self.last_result_update_time = 0
        self.result_update_interval = 2.0  # Only update displayed result every 2 seconds
        self.stable_result = None  # Store the last stable result
        
        # --- One-time freeze settings (freeze forever) ---
        self.freeze_enabled = True
        self.freeze_forever = True   # ✅ never change after freeze
        
        self.collect_window_seconds = 2.0   # collect for 2 seconds
        self.collect_target_count = 15      # OR stop when 15 valid samples collected
        self.collect_min_count = 8          # need at least 8 valid samples to freeze
        
        self.measurements = deque(maxlen=60)
        self.collect_start_time = 0.0
        
        self.frozen = False
        self.frozen_result = None
        
        # Eye landmark indices (MediaPipe Face Mesh)
        # Left eye: 33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246
        # Right eye: 362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398
        self.left_eye_indices = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246]
        self.right_eye_indices = [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398]
        
        # Voice assistant shared state
        self.shared_state = {
            'scan_active': False,
            'quality_score': 0,
            'issues': [],
            'suggestions': [],
            'scene_summary': {},
            'screening_result': None,
            'locked_at': None,
            'last_frame_result': None,
            'lock': threading.Lock()
        }
    
    def update_collection_and_maybe_freeze(self, sclera_analysis: Dict):
        """Collect b_med values while valid; freeze when enough (freeze forever)."""
        if self.frozen:
            return
        
        if not sclera_analysis or not sclera_analysis.get("valid"):
            return
        
        b_med = sclera_analysis.get("b_med")
        if b_med is None:
            return
        
        now = time.time()
        if self.collect_start_time == 0.0:
            self.collect_start_time = now
        
        self.measurements.append(float(b_med))
        
        elapsed = now - self.collect_start_time
        enough_count = len(self.measurements) >= self.collect_target_count
        enough_time = elapsed >= self.collect_window_seconds
        
        if (enough_count or enough_time) and len(self.measurements) >= self.collect_min_count:
            final_b = float(np.median(list(self.measurements)))
            
            if final_b < 12:
                risk = "Low"
            elif final_b < 18:
                risk = "Moderate"
            else:
                risk = "High"
            
            self.frozen = True
            locked_timestamp = time.time()
            self.frozen_result = {
                "risk_band": risk,
                "b_med": final_b,
                "message": f"FINAL (frozen): {risk} (b*={final_b:.1f})",
                "valid": True,
                "measurements_used": len(self.measurements),
            }
            
            # Update shared state locked_at
            with self.shared_state['lock']:
                self.shared_state['locked_at'] = locked_timestamp
            
            print(f"[FROZEN] risk={risk}, b*={final_b:.2f}, samples={len(self.measurements)}")
    
    def calculate_iou(self, bbox1: List[float], bbox2: List[float]) -> float:
        """Calculate Intersection over Union (IoU) between two bounding boxes."""
        x1_1, y1_1, x2_1, y2_1 = bbox1
        x1_2, y1_2, x2_2, y2_2 = bbox2
        
        # Calculate intersection
        x1_i = max(x1_1, x1_2)
        y1_i = max(y1_1, y1_2)
        x2_i = min(x2_1, x2_2)
        y2_i = min(y2_1, y2_2)
        
        if x2_i <= x1_i or y2_i <= y1_i:
            return 0.0
        
        intersection = (x2_i - x1_i) * (y2_i - y1_i)
        area1 = (x2_1 - x1_1) * (y2_1 - y1_1)
        area2 = (x2_2 - x1_2) * (y2_2 - y1_2)
        union = area1 + area2 - intersection
        
        return intersection / union if union > 0 else 0.0
    
    def calculate_center_movement(self, bbox1: List[float], bbox2: List[float]) -> float:
        """Calculate center movement as fraction of bbox diagonal."""
        x1_1, y1_1, x2_1, y2_1 = bbox1
        x1_2, y1_2, x2_2, y2_2 = bbox2
        
        center1 = ((x1_1 + x2_1) / 2, (y1_1 + y2_1) / 2)
        center2 = ((x1_2 + x2_2) / 2, (y1_2 + y2_2) / 2)
        
        movement = np.sqrt((center1[0] - center2[0])**2 + (center1[1] - center2[1])**2)
        diagonal = np.sqrt((x2_1 - x1_1)**2 + (y2_1 - y1_1)**2)
        
        return movement / diagonal if diagonal > 0 else float('inf')
    
    def check_stability_gate(self, bbox: List[float], confidence: float) -> bool:
        """
        Check if stability gate conditions are met to trigger Face Landmarker.
        
        Returns True if:
        - IoU(bbox_t, bbox_t-1) >= 0.85 for 12 consecutive frames
        - Center movement ≤ 0.03 × bbox_diagonal
        - Baby confidence ≥ 0.60
        - Cooldown since last analysis ≥ 1.0 sec
        """
        current_time = time.time()
        
        # Check cooldown
        if current_time - self.last_analysis_time < self.cooldown_seconds:
            return False
        
        # Check confidence
        if confidence < self.baby_conf_threshold:
            return False
        
        # Check stability if we have previous bbox
        if self.prev_bbox is None:
            self.prev_bbox = bbox
            self.stability_history.append(False)
            return False
        
        # Calculate IoU and center movement
        iou = self.calculate_iou(bbox, self.prev_bbox)
        center_movement = self.calculate_center_movement(bbox, self.prev_bbox)
        
        # Check thresholds
        is_stable = (
            iou >= self.iou_threshold and
            center_movement <= self.center_movement_threshold
        )
        
        self.stability_history.append(is_stable)
        self.prev_bbox = bbox
        
        # Check if we have enough stable frames
        if len(self.stability_history) >= self.stability_frames_required:
            if all(self.stability_history):
                return True
        
        return False
    
    def crop_and_resize_roi(self, frame: np.ndarray, bbox: List[float], target_width: int = 320) -> Tuple[np.ndarray, Tuple[int, int, int, int]]:
        """Crop baby ROI and resize to target width while keeping aspect ratio."""
        x1, y1, x2, y2 = [int(coord) for coord in bbox]
        
        # Ensure coordinates are within frame bounds
        h, w = frame.shape[:2]
        x1 = max(0, min(x1, w))
        y1 = max(0, min(y1, h))
        x2 = max(0, min(x2, w))
        y2 = max(0, min(y2, h))
        
        # Crop ROI
        roi = frame[y1:y2, x1:x2]
        
        if roi.size == 0:
            return None, (x1, y1, x2, y2)
        
        # Resize maintaining aspect ratio
        roi_h, roi_w = roi.shape[:2]
        aspect_ratio = roi_h / roi_w
        target_height = int(target_width * aspect_ratio)
        
        # Clamp to reasonable range (256-320 width)
        if target_width < 256:
            target_width = 256
        elif target_width > 320:
            target_width = 320
            target_height = int(320 * aspect_ratio)
        
        resized_roi = cv2.resize(roi, (target_width, target_height))
        
        return resized_roi, (x1, y1, x2, y2)
    
    def extract_sclera_mask(self, roi: np.ndarray, landmarks) -> Tuple[np.ndarray, float]:
        """
        Extract sclera mask using eye landmarks.
        Returns mask and face detection confidence.
        """
        h, w = roi.shape[:2]
        mask = np.zeros((h, w), dtype=np.uint8)
        
        if landmarks is None or len(landmarks) == 0:
            return mask, 0.0
        
        # MediaPipe Face Landmarker has 468 landmarks
        # CRITICAL ISSUE: We're using Face Mesh indices, but Face Landmarker uses DIFFERENT indices!
        # Solution: Use position-based detection instead of index-based
        
        # Try using bounding box approach around eye landmarks
        left_eye_points = []
        right_eye_points = []
        
        # Collect all eye-related landmarks using the indices we have
        valid_left_indices = 0
        valid_right_indices = 0
        
        for idx in self.left_eye_indices:
            if idx < len(landmarks):
                landmark = landmarks[idx]
                x = int(landmark.x * w)
                y = int(landmark.y * h)
                # Clamp to ROI bounds
                x = max(0, min(w-1, x))
                y = max(0, min(h-1, y))
                left_eye_points.append([x, y])
                valid_left_indices += 1
        
        for idx in self.right_eye_indices:
            if idx < len(landmarks):
                landmark = landmarks[idx]
                x = int(landmark.x * w)
                y = int(landmark.y * h)
                # Clamp to ROI bounds
                x = max(0, min(w-1, x))
                y = max(0, min(h-1, y))
                right_eye_points.append([x, y])
                valid_right_indices += 1
        
        # PRIMARY FIX: Use position-based detection instead of relying on specific indices
        # This works regardless of landmark index structure
        # Strategy: Find upper face region (where eyes are) and split into left/right
        
        # Get all landmarks in upper 40% of face (where eyes typically are)
        upper_face_landmarks = []
        for landmark in landmarks:
            if landmark.y < 0.4:  # Upper 40% of face
                x = int(landmark.x * w)
                y = int(landmark.y * h)
                x = max(0, min(w-1, x))
                y = max(0, min(h-1, y))
                upper_face_landmarks.append([x, y])
        
        # If we have enough upper face landmarks, use them
        if len(upper_face_landmarks) >= 8:
            xs = [p[0] for p in upper_face_landmarks]
            ys = [p[1] for p in upper_face_landmarks]
            x_min, x_max = max(0, min(xs) - 10), min(w-1, max(xs) + 10)
            y_min, y_max = max(0, min(ys) - 5), min(h-1, max(ys) + 10)
            
            # Split into left and right eye regions
            center_x = (x_min + x_max) // 2
            left_x_min, left_x_max = x_min, center_x
            right_x_min, right_x_max = center_x, x_max
            
            # Focus on upper 60% of eye region for sclera (sclera is above iris)
            eye_height = y_max - y_min
            if eye_height > 0:
                sclera_y_min = y_min
                sclera_y_max = y_min + int(eye_height * 0.6)
                
                # Fill left and right eye sclera regions
                mask[sclera_y_min:sclera_y_max, left_x_min:left_x_max] = 255
                mask[sclera_y_min:sclera_y_max, right_x_min:right_x_max] = 255
        
        # Also try the original approach if we got enough points
        if len(left_eye_points) >= 4 and len(right_eye_points) >= 4:
            # Create expanded bounding boxes around eyes for sclera detection
            for eye_points in [left_eye_points, right_eye_points]:
                if len(eye_points) >= 4:
                    # Get bounding box
                    xs = [p[0] for p in eye_points]
                    ys = [p[1] for p in eye_points]
                    x_min, x_max = max(0, min(xs) - 5), min(w-1, max(xs) + 5)
                    y_min, y_max = max(0, min(ys) - 5), min(h-1, max(ys) + 5)
                    
                    # Create a slightly expanded rectangular region
                    # Focus on upper portion (sclera is usually visible above iris)
                    eye_height = y_max - y_min
                    if eye_height > 0:
                        sclera_y_min = y_min
                        sclera_y_max = y_min + int(eye_height * 0.6)  # Upper 60% of eye region
                        
                        # Fill the sclera region
                        mask[sclera_y_min:sclera_y_max, x_min:x_max] = 255
            
            # Also try polygon approach as fallback if we have enough points
            for eye_points in [left_eye_points, right_eye_points]:
                if len(eye_points) >= 6:
                    pts = np.array(eye_points, dtype=np.int32)
                    # Create convex hull for more robust polygon
                    try:
                        hull = cv2.convexHull(pts)
                        # Expand hull slightly
                        center = np.mean(hull, axis=0).astype(int)[0]
                        expanded_hull = []
                        for pt in hull:
                            vec = pt[0] - center
                            expanded_pt = (pt[0] + vec * 0.2).astype(int)
                            expanded_pt[0] = max(0, min(w-1, expanded_pt[0]))
                            expanded_pt[1] = max(0, min(h-1, expanded_pt[1]))
                            expanded_hull.append([expanded_pt])
                        expanded_hull = np.array(expanded_hull, dtype=np.int32)
                        cv2.fillPoly(mask, [expanded_hull], 255)
                    except:
                        # Fallback to simple polygon
                        cv2.fillPoly(mask, [pts], 255)
        
        return mask, 1.0  # Assume confidence 1.0 if landmarks found
    
    def calculate_quality_score(self, result: Dict, sclera_analysis: Optional[Dict] = None) -> Tuple[int, List[str], List[str]]:
        """
        Calculate scan quality score (0-100) based on:
        - Baby detection confidence
        - Face/eyes tracking stability
        - Lighting quality
        - Motion blur (bbox stability)
        - ROI visibility
        
        Returns:
            tuple: (quality_score, issues, suggestions)
        """
        score = 0
        issues = []
        suggestions = []
        
        # 1. Baby detection (20 points)
        if result.get('has_baby'):
            baby_conf = result.get('baby_confidence', 0.0)
            if baby_conf >= 0.8:
                score += 20
            elif baby_conf >= 0.6:
                score += 15
                issues.append('Baby detection confidence is moderate')
            else:
                score += 10
                issues.append('Baby detection confidence is low')
                suggestions.append('Move closer to the baby')
        else:
            issues.append('No baby detected')
            suggestions.append('Position baby in frame')
        
        # 2. Face detection (25 points)
        if result.get('face_bbox') is not None:
            score += 25
        else:
            issues.append('Face not detected')
            suggestions.append('Ensure baby\'s face is clearly visible')
        
        # 3. Sclera analysis validity (25 points)
        if sclera_analysis and sclera_analysis.get('valid'):
            score += 25
            # Check pixel count
            pixel_count = sclera_analysis.get('pixel_count', 0)
            if pixel_count < 500:
                issues.append('Limited sclera visibility')
                suggestions.append('Ensure eyes are clearly visible')
        else:
            if sclera_analysis:
                msg = sclera_analysis.get('message', 'Sclera analysis failed')
                issues.append(msg)
                if 'lighting' in msg.lower():
                    suggestions.append('Improve lighting - try near a window')
                elif 'pixels' in msg.lower():
                    suggestions.append('Move closer or adjust angle')
            else:
                issues.append('Sclera analysis not available')
                suggestions.append('Wait for face tracking to stabilize')
        
        # 4. Lighting quality (15 points)
        if sclera_analysis:
            L_mean = sclera_analysis.get('L_mean', 0)
            a_mean = sclera_analysis.get('a_mean', 0)
            if 40 <= L_mean <= 85 and abs(a_mean) < 15:
                score += 15
            elif 35 <= L_mean <= 90 and abs(a_mean) < 20:
                score += 10
                issues.append('Lighting could be improved')
                suggestions.append('Try neutral lighting near a window')
            else:
                score += 5
                issues.append('Poor lighting conditions')
                suggestions.append('Move to better lighting area')
        
        # 5. Stability (15 points)
        if len(self.stability_history) >= self.stability_frames_required:
            if all(self.stability_history):
                score += 15
            elif sum(self.stability_history) >= self.stability_frames_required * 0.7:
                score += 10
                issues.append('Some movement detected')
                suggestions.append('Hold camera steady')
            else:
                score += 5
                issues.append('Too much movement')
                suggestions.append('Keep camera still for better results')
        else:
            issues.append('Collecting stability data')
        
        # Clamp score to 0-100
        score = max(0, min(100, score))
        
        return score, issues, suggestions
    
    def analyze_sclera(self, roi: np.ndarray, mask: np.ndarray) -> Dict:
        """
        Analyze sclera pixels for jaundice risk.
        Returns analysis results including risk band.
        """
        # Convert ROI to Lab color space
        roi_lab = cv2.cvtColor(roi, cv2.COLOR_BGR2LAB)
        L, a, b = cv2.split(roi_lab)
        
        # ✅ Convert to signed "centered" channels
        # OpenCV LAB returns a,b in 0-255 where 128 is neutral
        # We need to center around 0 for proper filtering
        a_c = a.astype(np.int16) - 128
        b_c = b.astype(np.int16) - 128
        
        # Get mask pixels
        mask_pixels = mask > 0
        
        if np.sum(mask_pixels) == 0:
            return {
                'risk_band': 'Uncertain',
                'b_med': None,
                'confidence': 0.0,
                'message': 'No sclera pixels detected',
                'valid': False
            }
        
        # Filter pixels
        # Remove too dark: L < 35
        # Remove too saturated: abs(a_c) > 18 (now centered around 0)
        # Remove specular highlights: L > 95
        valid_pixels = (
            mask_pixels &
            (L >= 35) &
            (L <= 95) &
            (np.abs(a_c) <= 18)
        )
        
        valid_count = int(np.sum(valid_pixels))
        
        # Check minimum pixel count (adaptive: 200 pixels or 0.2% of ROI, whichever is larger)
        # Made easier for hackathon demo
        roi_area = roi.shape[0] * roi.shape[1]
        min_pixels = max(200, int(roi_area * 0.002))
        
        if valid_count < min_pixels:
            return {
                'risk_band': 'Uncertain',
                'b_med': None,
                'confidence': 0.0,
                'message': f'Insufficient sclera pixels ({valid_count} < {min_pixels})',
                'valid': False
            }
        
        # ✅ Use centered b* for yellowing (b_c is now centered around 0)
        b_values = b_c[valid_pixels]
        b_med_raw = float(np.median(b_values))  # Raw value for this frame
        
        # Check lighting quality
        L_mean = float(np.mean(L[valid_pixels]))
        a_mean = float(np.mean(a_c[valid_pixels]))  # ✅ centered
        
        # Lighting quality check (relaxed for hackathon)
        if not (35 <= L_mean <= 90) or a_mean >= 20:
            return {
                'risk_band': 'Uncertain',
                'b_med': b_med_raw,
                'confidence': 0.0,
                'message': 'Poor lighting - try neutral light',
                'valid': False
            }
        
        # Add raw value to history for smoothing
        self.b_med_history.append(b_med_raw)
        
        # Use median of last 15 values for final score (smoothing for stability)
        # Require at least 10 measurements before reporting
        if len(self.b_med_history) >= 10:
            smoothed_b_med = float(np.median(list(self.b_med_history)))
            b_med = smoothed_b_med
        elif len(self.b_med_history) >= 5:
            # Use median of available values if we have at least 5
            smoothed_b_med = float(np.median(list(self.b_med_history)))
            b_med = smoothed_b_med
        else:
            # Not enough data yet, use raw value but mark as uncertain
            b_med = b_med_raw
            if len(self.b_med_history) < 5:
                return {
                    'risk_band': 'Uncertain',
                    'b_med': b_med_raw,
                    'confidence': 0.0,
                    'message': 'Collecting measurements...',
                    'valid': False,
                    'pixel_count': valid_count,
                    'L_mean': L_mean,
                    'a_mean': a_mean
                }
        
        # ✅ Thresholds now make sense because b_med is centered around 0
        # Higher b* = more yellow
        if b_med < 12:
            risk_band = 'Low'
        elif b_med < 18:
            risk_band = 'Moderate'
        else:
            risk_band = 'High'
        
        return {
            'risk_band': risk_band,
            'b_med': b_med,
            'confidence': 1.0,
            'message': f'Sclera yellowing estimate: {risk_band}',
            'valid': True,
            'pixel_count': valid_count,
            'L_mean': L_mean,
            'a_mean': a_mean
        }
    
    def process_frame(self, frame: np.ndarray) -> Tuple[np.ndarray, Dict]:
        """
        Process a single video frame for baby detection and jaundice risk assessment.
        
        Returns:
            tuple: (processed_frame, result_dict)
        """
        if frame is None:
            return None, {
                'has_baby': False,
                'baby_bbox': None,
                'face_bbox': None,
                'sclera_analysis': None,
                'message': 'Invalid frame'
            }
        
        h, w = frame.shape[:2]
        processed_frame = frame.copy()
        current_time = time.time()
        
        # Run YOLO detection
        results = self.model(
            frame,
            conf=self.conf_thres,
            iou=self.iou_nms,
            imgsz=self.input_size,
            verbose=False
        )
        
        # Find top 1 baby bbox (person with highest confidence)
        baby_bbox = None
        baby_conf = 0.0
        
        for result in results:
            boxes = result.boxes
            for box in boxes:
                cls_id = int(box.cls[0])
                conf = float(box.conf[0])
                
                if cls_id == self.person_class_id and conf > baby_conf:
                    x1, y1, x2, y2 = box.xyxy[0].cpu().numpy()
                    baby_bbox = [float(x1), float(y1), float(x2), float(y2)]
                    baby_conf = conf
        
        result = {
            'has_baby': baby_bbox is not None,
            'baby_bbox': baby_bbox,
            'baby_confidence': baby_conf,
            'face_bbox': None,
            'sclera_analysis': None,
            'message': 'No baby detected'
        }
        
        if baby_bbox is None:
            # Reset tracking state
            self.prev_bbox = None
            self.stability_history.clear()
            self.face_found = False
            return processed_frame, result
        
        # Draw baby bbox
        x1, y1, x2, y2 = [int(coord) for coord in baby_bbox]
        cv2.rectangle(processed_frame, (x1, y1), (x2, y2), (0, 255, 0), 2)
        cv2.putText(processed_frame, f'Baby {baby_conf:.2f}', 
                   (x1, y1 - 10), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 255, 0), 2)
        
        # Check stability gate
        should_run_face_landmarker = False
        
        # ✅ Freeze forever: do not analyze again after frozen
        if self.freeze_enabled and self.frozen:
            should_run_face_landmarker = False
        else:
            # normal logic
            if self.check_stability_gate(baby_bbox, baby_conf):
                should_run_face_landmarker = True
                self.last_analysis_time = current_time
            else:
                # Check if we should retry (face not found, run at lower frequency)
                if not self.face_found:
                    time_since_last = (current_time - self.last_face_landmarker_time) * 1000  # ms
                    if time_since_last >= self.frame_interval_retry:
                        should_run_face_landmarker = True
                else:
                    # Face found, run at stable frequency
                    time_since_last = (current_time - self.last_face_landmarker_time) * 1000  # ms
                    if time_since_last >= self.frame_interval_stable:
                        should_run_face_landmarker = True
        
        # Run Face Landmarker if conditions met
        sclera_analysis = None
        face_bbox = None
        
        if should_run_face_landmarker:
            self.last_face_landmarker_time = current_time
            
            # Crop and resize ROI (increased from 256 to 320 for better landmark detection)
            roi, (roi_x1, roi_y1, roi_x2, roi_y2) = self.crop_and_resize_roi(frame, baby_bbox, target_width=320)
            
            if roi is not None:
                # Convert BGR to RGB for MediaPipe
                roi_rgb = cv2.cvtColor(roi, cv2.COLOR_BGR2RGB)
                
                # Create MediaPipe Image
                mp_img = mp_image.Image(image_format=mp_image.ImageFormat.SRGB, data=roi_rgb)
                
                # Run Face Landmarker (VIDEO mode requires timestamp)
                timestamp_ms = int(current_time * 1000)
                face_results = self.face_landmarker.detect_for_video(mp_img, timestamp_ms)
                
                if face_results.face_landmarks:
                    self.face_found = True
                    landmarks = face_results.face_landmarks[0]
                    
                    # Extract sclera mask
                    sclera_mask, face_conf = self.extract_sclera_mask(roi, landmarks)
                    
                    # Debug: check mask pixel count
                    mask_pixel_count = np.sum(sclera_mask > 0)
                    
                    # Analyze sclera
                    sclera_analysis = self.analyze_sclera(roi, sclera_mask)
                    
                    # ✅ Collect measurements and freeze when ready
                    self.update_collection_and_maybe_freeze(sclera_analysis)
                    
                    # If we just froze, overwrite sclera_analysis with the frozen result for display
                    if self.frozen and self.frozen_result:
                        sclera_analysis = self.frozen_result
                    
                    # Add debug info to analysis
                    if sclera_analysis:
                        sclera_analysis['mask_pixel_count'] = mask_pixel_count
                    
                    # Calculate face bbox in original frame coordinates
                    # Get face bounding box from landmarks
                    face_x_coords = [lm.x for lm in landmarks]
                    face_y_coords = [lm.y for lm in landmarks]
                    
                    face_x_min = int(min(face_x_coords) * roi.shape[1])
                    face_y_min = int(min(face_y_coords) * roi.shape[0])
                    face_x_max = int(max(face_x_coords) * roi.shape[1])
                    face_y_max = int(max(face_y_coords) * roi.shape[0])
                    
                    # Map back to original frame coordinates
                    scale_x = (roi_x2 - roi_x1) / roi.shape[1]
                    scale_y = (roi_y2 - roi_y1) / roi.shape[0]
                    
                    face_bbox = [
                        roi_x1 + face_x_min * scale_x,
                        roi_y1 + face_y_min * scale_y,
                        roi_x1 + face_x_max * scale_x,
                        roi_y1 + face_y_max * scale_y
                    ]
                    
                    result['face_bbox'] = face_bbox
                    result['sclera_analysis'] = sclera_analysis
                else:
                    self.face_found = False
        
        # Calculate quality score and update shared state
        quality_score, issues, suggestions = self.calculate_quality_score(result, sclera_analysis)
        
        # Update shared state (thread-safe)
        with self.shared_state['lock']:
            self.shared_state['quality_score'] = quality_score
            self.shared_state['issues'] = issues
            self.shared_state['suggestions'] = suggestions
            self.shared_state['last_frame_result'] = result
            
            # Update scene summary (YOLO detections)
            scene_objects = []
            for result_obj in results:
                boxes = result_obj.boxes
                if boxes is not None:
                    for box in boxes:
                        cls_id = int(box.cls[0])
                        conf = float(box.conf[0])
                        x1, y1, x2, y2 = box.xyxy[0].cpu().numpy()
                        center_x = (x1 + x2) / 2
                        w_frame = frame.shape[1]
                        position = "left" if center_x < w_frame / 3 else ("right" if center_x > 2 * w_frame / 3 else "center")
                        scene_objects.append({
                            'class_id': cls_id,
                            'confidence': conf,
                            'position': position
                        })
            self.shared_state['scene_summary'] = {'objects': scene_objects}
            
            # Update screening result if available
            if self.frozen and self.frozen_result:
                # Calculate screening score (0-100) from b_med
                b_med = self.frozen_result.get('b_med', 0)
                screening_score = min(100, max(0, (b_med + 20) * 2))  # Rough mapping
                self.shared_state['screening_result'] = {
                    'risk_band': self.frozen_result['risk_band'],
                    'score': screening_score,
                    'confidence': 1.0,
                    'locked_at': self.shared_state.get('locked_at'),
                    'disclaimer': 'This is a screening tool, not a medical diagnosis. Confirm with TcB/TSB measurements.'
                }
            elif sclera_analysis and sclera_analysis.get('valid'):
                # Calculate screening score (0-100) from b_med
                b_med = sclera_analysis.get('b_med', 0)
                # Map b_med to 0-100 scale (b_med is typically -128 to 127, but we use centered 0-50 range)
                screening_score = min(100, max(0, (b_med + 20) * 2))  # Rough mapping
                self.shared_state['screening_result'] = {
                    'risk_band': sclera_analysis.get('risk_band', 'Uncertain'),
                    'score': screening_score,
                    'confidence': sclera_analysis.get('confidence', 0.0),
                    'locked_at': None,
                    'disclaimer': 'This is a screening tool, not a medical diagnosis. Confirm with TcB/TSB measurements.'
                }
        
        # Draw face bbox if available
        if face_bbox:
            fx1, fy1, fx2, fy2 = [int(coord) for coord in face_bbox]
            cv2.rectangle(processed_frame, (fx1, fy1), (fx2, fy2), (255, 0, 255), 2)
            cv2.putText(processed_frame, 'Face', (fx1, fy1 - 10),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 0, 255), 2)
        
        # Draw sclera mask info if available (for debugging)
        if sclera_analysis:
            mask_count = sclera_analysis.get('mask_pixel_count', 0)
            if mask_count > 0:
                cv2.putText(processed_frame, f'Mask: {mask_count}px', (10, 110),
                           cv2.FONT_HERSHEY_SIMPLEX, 0.4, (255, 255, 0), 1)
        
        # Display sclera analysis results with freeze state machine
        if self.freeze_enabled and self.frozen and self.frozen_result:
            # Show frozen result
            risk_band = self.frozen_result['risk_band']
            b_med = self.frozen_result['b_med']
            measurements_used = self.frozen_result.get('measurements_used', 0)
            
            # Color coding
            if risk_band == 'Low':
                color = (0, 255, 0)  # Green
            elif risk_band == 'Moderate':
                color = (0, 165, 255)  # Orange
            else:
                color = (0, 0, 255)  # Red
            
            cv2.putText(processed_frame,
                       f"FROZEN: {risk_band}  b*={b_med:.1f}",
                       (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2)
            cv2.putText(processed_frame,
                       f"Samples: {measurements_used}",
                       (10, 60), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 1)
            
            # Disclaimer
            cv2.putText(processed_frame, "Not a medical diagnosis", (10, 85),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1)
            cv2.putText(processed_frame, "Confirm with TcB/TSB", (10, 105),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1)
            
            result['message'] = self.frozen_result['message']
            result['sclera_analysis'] = self.frozen_result
        elif self.freeze_enabled and not self.frozen:
            # Show collecting progress
            m = len(self.measurements)
            cv2.putText(processed_frame,
                       f"Collecting... {m}/{self.collect_target_count}",
                       (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 0), 2)
            if m > 0:
                elapsed = current_time - self.collect_start_time if self.collect_start_time > 0 else 0
                cv2.putText(processed_frame, f"Time: {elapsed:.1f}s / {self.collect_window_seconds:.1f}s", (10, 60),
                           cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1)
            result['message'] = f'Collecting measurements... ({m}/{self.collect_target_count})'
        elif sclera_analysis and sclera_analysis['valid']:
            # Fallback: show normal result if freeze disabled
            risk_band = sclera_analysis['risk_band']
            b_med = sclera_analysis['b_med']
            
            # Color coding
            if risk_band == 'Low':
                color = (0, 255, 0)  # Green
            elif risk_band == 'Moderate':
                color = (0, 165, 255)  # Orange
            else:
                color = (0, 0, 255)  # Red
            
            text = f"Sclera: {risk_band} (b*={b_med:.1f})"
            cv2.putText(processed_frame, text, (10, 30),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.7, color, 2)
            
            # Disclaimer
            cv2.putText(processed_frame, "Not a medical diagnosis", (10, 60),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1)
            cv2.putText(processed_frame, "Confirm with TcB/TSB", (10, 80),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1)
            
            result['message'] = sclera_analysis['message']
        elif sclera_analysis and not sclera_analysis['valid']:
            cv2.putText(processed_frame, sclera_analysis['message'], (10, 30),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 255), 2)
            result['message'] = sclera_analysis['message']
        else:
            result['message'] = f'Baby detected (conf: {baby_conf:.2f})'
        
        return processed_frame, result
    
    def process_image(self, image: np.ndarray) -> Tuple[np.ndarray, Dict]:
        """
        Process a single image for baby detection and jaundice risk assessment.
        This is optimized for single image analysis (no freeze logic).
        
        Args:
            image: Input image as numpy array (BGR format)
            
        Returns:
            tuple: (processed_image, result_dict)
        """
        # Force disable freeze for single image processing
        self.freeze_enabled = False
        self.frozen = False
        self.frozen_result = None
        self.measurements.clear()
        self.collect_start_time = 0.0
        
        if image is None:
            return None, {
                'has_baby': False,
                'baby_bbox': None,
                'face_bbox': None,
                'sclera_analysis': None,
                'message': 'Invalid image'
            }
        
        h, w = image.shape[:2]
        processed_image = image.copy()
        current_time = time.time()
        
        # Run YOLO detection (use very low confidence for single images)
        # Try multiple thresholds to catch all possible detections
        image_conf_thres = 0.15  # Even lower threshold for image uploads
        
        # Also try with larger input size for better detection of small objects
        results = self.model(
            image,
            conf=image_conf_thres,
            iou=self.iou_nms,
            imgsz=1280,  # Larger input size for better small object detection
            verbose=False
        )
        
        # Find top 1 baby bbox (person with highest confidence)
        baby_bbox = None
        baby_conf = 0.0
        all_detections = []  # For debugging
        person_detections = []  # Track all person detections
        
        for result in results:
            boxes = result.boxes
            if boxes is not None and len(boxes) > 0:
                for box in boxes:
                    cls_id = int(box.cls[0])
                    conf = float(box.conf[0])
                    all_detections.append((cls_id, conf))
                    
                    # Track person detections separately
                    if cls_id == self.person_class_id:
                        person_detections.append(conf)
                        if conf > baby_conf:
                            x1, y1, x2, y2 = box.xyxy[0].cpu().numpy()
                            baby_bbox = [float(x1), float(y1), float(x2), float(y2)]
                            baby_conf = conf
        
        result = {
            'has_baby': baby_bbox is not None,
            'baby_bbox': baby_bbox,
            'baby_confidence': baby_conf,
            'face_bbox': None,
            'sclera_analysis': None,
            'message': 'No baby detected',
            'debug_info': {
                'all_detections': all_detections,
                'confidence_threshold_used': image_conf_thres
            }
        }
        
        if baby_bbox is None:
            # Add debug message with more details
            if person_detections:
                result['message'] = f'Person detected but confidence too low. Found {len(person_detections)} person(s) with max confidence: {max(person_detections):.2%}'
            elif all_detections:
                detected_classes = [f"class_{cls_id}(conf={conf:.2f})" for cls_id, conf in all_detections[:5]]
                result['message'] = f'No person detected. Found other objects: {", ".join(detected_classes)}'
            else:
                result['message'] = 'No detections found. Image may be too blurry, too dark, or contain no detectable objects.'
            
            # Update debug info
            result['debug_info']['person_detections'] = person_detections
            result['debug_info']['person_count'] = len(person_detections)
            if person_detections:
                result['debug_info']['max_person_confidence'] = max(person_detections)
            
            return processed_image, result
        
        # Draw baby bbox
        x1, y1, x2, y2 = [int(coord) for coord in baby_bbox]
        cv2.rectangle(processed_image, (x1, y1), (x2, y2), (0, 255, 0), 2)
        cv2.putText(processed_image, f'Baby {baby_conf:.2f}', 
                   (x1, y1 - 10), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 255, 0), 2)
        
        # For single image, always try to run Face Landmarker
        sclera_analysis = None
        face_bbox = None
        
        # Crop and resize ROI
        roi, (roi_x1, roi_y1, roi_x2, roi_y2) = self.crop_and_resize_roi(image, baby_bbox, target_width=320)
        
        if roi is not None:
            # Convert BGR to RGB for MediaPipe
            roi_rgb = cv2.cvtColor(roi, cv2.COLOR_BGR2RGB)
            
            # Create MediaPipe Image (use IMAGE mode for single images)
            mp_img = mp_image.Image(image_format=mp_image.ImageFormat.SRGB, data=roi_rgb)
            
            # Run Face Landmarker (IMAGE mode for single images)
            face_results = self.face_landmarker_image.detect(mp_img)
            
            if face_results.face_landmarks:
                landmarks = face_results.face_landmarks[0]
                
                # Extract sclera mask
                sclera_mask, face_conf = self.extract_sclera_mask(roi, landmarks)
                
                # Analyze sclera
                sclera_analysis = self.analyze_sclera(roi, sclera_mask)
                
                # Add debug info
                if sclera_analysis:
                    mask_pixel_count = np.sum(sclera_mask > 0)
                    sclera_analysis['mask_pixel_count'] = mask_pixel_count
                
                # Calculate face bbox in original image coordinates
                face_x_coords = [lm.x for lm in landmarks]
                face_y_coords = [lm.y for lm in landmarks]
                
                face_x_min = int(min(face_x_coords) * roi.shape[1])
                face_y_min = int(min(face_y_coords) * roi.shape[0])
                face_x_max = int(max(face_x_coords) * roi.shape[1])
                face_y_max = int(max(face_y_coords) * roi.shape[0])
                
                # Map back to original image coordinates
                scale_x = (roi_x2 - roi_x1) / roi.shape[1]
                scale_y = (roi_y2 - roi_y1) / roi.shape[0]
                
                face_bbox = [
                    roi_x1 + face_x_min * scale_x,
                    roi_y1 + face_y_min * scale_y,
                    roi_x1 + face_x_max * scale_x,
                    roi_y1 + face_y_max * scale_y
                ]
                
                result['face_bbox'] = face_bbox
                result['sclera_analysis'] = sclera_analysis
        
        # Draw face bbox if available
        if face_bbox:
            fx1, fy1, fx2, fy2 = [int(coord) for coord in face_bbox]
            cv2.rectangle(processed_image, (fx1, fy1), (fx2, fy2), (255, 0, 255), 2)
            cv2.putText(processed_image, 'Face', (fx1, fy1 - 10),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 0, 255), 2)
        
        # Display sclera analysis results
        if sclera_analysis and sclera_analysis['valid']:
            risk_band = sclera_analysis['risk_band']
            b_med = sclera_analysis['b_med']
            
            # Color coding
            if risk_band == 'Low':
                color = (0, 255, 0)  # Green
            elif risk_band == 'Moderate':
                color = (0, 165, 255)  # Orange
            else:
                color = (0, 0, 255)  # Red
            
            text = f"Sclera: {risk_band} (b*={b_med:.1f})"
            cv2.putText(processed_image, text, (10, 30),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.7, color, 2)
            
            # Disclaimer
            cv2.putText(processed_image, "Not a medical diagnosis", (10, 60),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1)
            cv2.putText(processed_image, "Confirm with TcB/TSB", (10, 80),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1)
            
            result['message'] = sclera_analysis['message']
        elif sclera_analysis and not sclera_analysis['valid']:
            cv2.putText(processed_image, sclera_analysis['message'], (10, 30),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 255), 2)
            result['message'] = sclera_analysis['message']
        else:
            result['message'] = f'Baby detected (conf: {baby_conf:.2f})'
        
        return processed_image, result
    
    def detect_realtime(self, source=0, show_fps=True, window_name="Baby Detection with Jaundice Risk"):
        """
        Real-time baby detection and jaundice risk assessment from webcam or video file.
        
        Args:
            source: Video source (0 for webcam, or path to video file)
            show_fps: Whether to display FPS on the video
            window_name: Name of the display window
        """
        # Open video source
        if isinstance(source, (int, str)) and str(source).isdigit():
            cap = cv2.VideoCapture(int(source))
        else:
            cap = cv2.VideoCapture(str(source))
        
        if not cap.isOpened():
            print(f"Error: Could not open video source {source}")
            return
        
        # FPS tracking
        fps_start_time = time.time()
        fps_frame_count = 0
        fps = 0
        
        print("Starting real-time detection...")
        print("Press 'q' to quit")
        print("Press 's' to save current frame")
        print("Press 'r' to reset freeze (if frozen)")
        
        frame_count = 0
        
        try:
            while True:
                ret, frame = cap.read()
                if not ret:
                    print("End of video or failed to read frame")
                    break
                
                # Process frame
                processed_frame, result = self.process_frame(frame)
                
                if processed_frame is None:
                    continue
                
                # Calculate and display FPS
                if show_fps:
                    fps_frame_count += 1
                    if fps_frame_count >= 30:
                        fps = fps_frame_count / (time.time() - fps_start_time)
                        fps_start_time = time.time()
                        fps_frame_count = 0
                    
                    cv2.putText(processed_frame, f'FPS: {fps:.1f}',
                               (10, processed_frame.shape[0] - 10),
                               cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2)
                
                # Display frame
                cv2.imshow(window_name, processed_frame)
                
                # Print status periodically
                if frame_count % 30 == 0 and result['has_baby']:
                    print(f"Frame {frame_count}: {result['message']}")
                    if result['sclera_analysis'] and result['sclera_analysis']['valid']:
                        print(f"  Risk: {result['sclera_analysis']['risk_band']}, b*={result['sclera_analysis']['b_med']:.2f}")
                
                frame_count += 1
                
                # Handle key presses
                key = cv2.waitKey(1) & 0xFF
                if key == ord('q'):
                    break
                elif key == ord('s'):
                    filename = f"baby_detection_frame_{int(time.time())}.jpg"
                    cv2.imwrite(filename, processed_frame)
                    print(f"Frame saved as {filename}")
                elif key == ord('r'):
                    if self.freeze_enabled:
                        self.frozen = False
                        self.frozen_result = None
                        self.measurements.clear()
                        self.collect_start_time = 0.0
                        print("Reset freeze; collecting again.")
        
        except KeyboardInterrupt:
            print("\nInterrupted by user")
        
        finally:
            cap.release()
            cv2.destroyAllWindows()
            self.face_landmarker.close()
            print("Real-time detection stopped")
    
    def detect_realtime_voice(self, source=0, api_key: str = None, show_fps=True, window_name="Baby Detection - Voice Guided"):
        """
        Real-time baby detection with voice-guided assistant.
        Runs 3 concurrent loops: vision, scan controller, voice agent.
        
        Args:
            source: Video source (0 for webcam, or path to video file)
            api_key: OpenAI API key for voice assistant
            show_fps: Whether to display FPS
            window_name: Name of the display window
        """
        if not api_key:
            print("Error: OpenAI API key required for voice mode")
            return
        
        # Initialize voice assistant
        assistant = VoiceAssistant(self, api_key)
        
        # Open video source
        if isinstance(source, (int, str)) and str(source).isdigit():
            cap = cv2.VideoCapture(int(source))
        else:
            cap = cv2.VideoCapture(str(source))
        
        if not cap.isOpened():
            print(f"Error: Could not open video source {source}")
            return
        
        # FPS tracking
        fps_start_time = time.time()
        fps_frame_count = 0
        fps = 0
        
        print("Starting voice-guided detection...")
        print("\n" + "="*60)
        print("VOICE MODE ACTIVE - Auto-scanning enabled")
        print("="*60)
        print("Flow:")
        print("  1. Scanning starts automatically")
        print("  2. Wait for scan results (YOLO + MediaPipe processing)")
        print("  3. Result will be announced when ready")
        print("  4. Then you can ask questions")
        print("\nCommands you can say after result:")
        print("  - 'what's the result?' - Get screening result details")
        print("  - 'what's the status?' - Get scan quality feedback")
        print("  - 'what's in front of me?' - Scene description")
        print("  - 'rescan' - Reset and start over")
        print("\nPress 'q' in the camera window to quit")
        print("="*60 + "\n")
        
        # Voice input queue
        voice_queue = queue.Queue()
        assistant.running = True
        
        # Threading events to control turn-taking
        listening_active = threading.Event()
        ai_speaking = threading.Event()
        
        # Voice input thread - records from microphone with text fallback
        def voice_input_thread():
            time.sleep(2)  # Wait a bit before starting
            mic_available = True
            # Don't set listening_active here - wait for results first
            
            while assistant.running:
                try:
                    # Only listen when not speaking and listening is active
                    # listening_active will be set after results are announced
                    if not listening_active.is_set() or ai_speaking.is_set():
                        time.sleep(0.3)
                        continue
                    
                    if mic_available:
                        # Try microphone input
                        user_input = assistant.record_from_microphone(duration=5.0, min_duration=1.0)
                        
                        if user_input and user_input.strip():
                            print(f"[✓ You said] {user_input}")
                            voice_queue.put(user_input.strip())
                            listening_active.clear()  # Stop listening while processing
                        else:
                            # No speech detected, wait before next attempt
                            time.sleep(1)
                    else:
                        # Mic not available, use text input
                        try:
                            user_input = input("\n[Type your command] ").strip()
                            if user_input:
                                if user_input.lower() in ['q', 'quit', 'exit']:
                                    assistant.running = False
                                    break
                                voice_queue.put(user_input)
                                listening_active.clear()
                        except:
                            time.sleep(1)
                            
                except ImportError:
                    # sounddevice not installed, switch to text mode
                    if mic_available:
                        print("\n[Microphone not available. Switching to text input mode]")
                        print("[Type 'q' to quit]\n")
                        mic_available = False
                except (EOFError, KeyboardInterrupt):
                    break
                except Exception as e:
                    if mic_available:
                        print(f"[Mic error: {e}] Switching to text input...")
                        mic_available = False
                    time.sleep(1)
        
        voice_thread = threading.Thread(target=voice_input_thread, daemon=True, name="voice_input_thread")
        voice_thread.start()
        
        # Note: Text input is handled in the voice thread as fallback
        # No separate text thread needed
        
        # Auto-start scan silently
        with self.shared_state['lock']:
            self.shared_state['scan_active'] = True
        
        # Don't speak initially - wait for scan results
        # Keep listening disabled until we have results
        listening_active.clear()  # Don't listen until results are ready
        ai_speaking.clear()
        
        print("[Scanning started. Waiting for results...]")
        
        frame_count = 0
        last_voice_check = time.time()
        voice_check_interval = 0.5  # Check for voice input every 0.5 seconds
        last_result_announced = False  # Track if we've announced the result
        scan_started_announced = False  # Track if we've announced scan start
        
        try:
            while True:
                ret, frame = cap.read()
                if not ret:
                    print("End of video or failed to read frame")
                    break
                
                # Process frame
                processed_frame, result = self.process_frame(frame)
                
                if processed_frame is None:
                    continue
                
                # Calculate and display FPS
                if show_fps:
                    fps_frame_count += 1
                    if fps_frame_count >= 30:
                        fps = fps_frame_count / (time.time() - fps_start_time)
                        fps_start_time = time.time()
                        fps_frame_count = 0
                    
                    cv2.putText(processed_frame, f'FPS: {fps:.1f}',
                               (10, processed_frame.shape[0] - 10),
                               cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2)
                
                # Display quality score
                with self.shared_state['lock']:
                    quality_score = self.shared_state['quality_score']
                    scan_active = self.shared_state['scan_active']
                
                cv2.putText(processed_frame, f'Quality: {quality_score}/100',
                        (10, processed_frame.shape[0] - 40),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.6, 
                        (0, 255, 0) if quality_score >= 70 else ((0, 165, 255) if quality_score >= 50 else (0, 0, 255)),
                        2)
                
                if scan_active:
                    cv2.putText(processed_frame, 'SCANNING',
                               (10, processed_frame.shape[0] - 70),
                               cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 0), 2)
                
                # Display frame
                cv2.imshow(window_name, processed_frame)
                
                # Process voice input
                current_time = time.time()
                if current_time - last_voice_check >= voice_check_interval:
                    last_voice_check = current_time
                    try:
                        user_input = voice_queue.get_nowait()
                        if user_input.lower() in ['q', 'quit', 'exit']:
                            break
                        
                        # Mark AI as speaking
                        ai_speaking.set()
                        
                        # Process with assistant
                        response = assistant.process_user_input(user_input)
                        print(f"[Assistant] {response}")
                        assistant.speak(response)
                        
                        # Wait for speech to finish, then re-enable listening
                        time.sleep(0.5)  # Brief pause after speaking
                        ai_speaking.clear()
                        listening_active.set()  # Re-enable listening
                        
                    except queue.Empty:
                        pass
                    
                    # Announce scan start (once, silently in background)
                    if scan_active and not scan_started_announced and frame_count > 30:  # After ~1 second
                        print("[Scanning in progress...]")
                        scan_started_announced = True
                    
                    # Announce result when it first locks (once) - this is the main announcement
                    if self.frozen and self.frozen_result and not last_result_announced:
                        risk = self.frozen_result['risk_band']
                        b_med = self.frozen_result.get('b_med', 0)
                        
                        # Mark AI as speaking
                        ai_speaking.set()
                        listening_active.clear()  # Stop listening while speaking
                        
                        # Announce the result
                        result_message = f"Scan complete. Result: {risk} risk screening."
                        if risk == "Low":
                            result_message += " This is not a medical diagnosis. Confirm with TcB or TSB measurements."
                        elif risk == "Moderate":
                            result_message += " Please consult a healthcare provider. This is not a medical diagnosis."
                        else:
                            result_message += " Seek medical attention. This is a screening tool, not a diagnosis."
                        
                        print(f"[Assistant] {result_message}")
                        assistant.speak(result_message)
                        
                        # Wait for speech to finish, then enable listening
                        time.sleep(0.5)  # Brief pause after speaking
                        ai_speaking.clear()
                        listening_active.set()  # Now enable listening for user questions
                        last_result_announced = True
                        print("[Ready for your questions. You can ask about the result or say 'rescan' to start over.]")
                
                frame_count += 1
                
                # Handle key presses
                key = cv2.waitKey(1) & 0xFF
                if key == ord('q'):
                    break
        
        except KeyboardInterrupt:
            print("\nInterrupted by user")
        
        finally:
            assistant.running = False
            cap.release()
            cv2.destroyAllWindows()
            self.face_landmarker.close()
            assistant.speak("Voice guided detection stopped")
            print("Voice-guided detection stopped")
    
    def close(self):
        """Close all Face Landmarker instances"""
        if hasattr(self, 'face_landmarker'):
            self.face_landmarker.close()
        if hasattr(self, 'face_landmarker_image'):
            self.face_landmarker_image.close()


class VoiceAssistant:
    """
    Voice-guided scanning assistant using OpenAI APIs.
    Never guesses medical facts - only uses measured data from vision pipeline.
    """
    
    def __init__(self, detector: BabyDetector, api_key: str):
        """
        Initialize voice assistant.
        
        Args:
            detector: BabyDetector instance with shared state
            api_key: OpenAI API key
        """
        self.detector = detector
        self.api_key = api_key
        self.client = None
        self.running = False
        
        # Initialize OpenAI client
        try:
            from openai import OpenAI  # type: ignore
            self.client = OpenAI(api_key=api_key)
        except ImportError:
            print("Warning: openai package not installed. Install with: pip install openai")
            self.client = None
        
        # Medical guardrails system prompt
        self.system_prompt = """You are a screening assistant for jaundice risk assessment, NOT a diagnostic clinician.

CRITICAL RULES:
1. Keep responses SHORT and CONCISE (1-2 sentences max).
2. Never estimate bilirubin levels. Never prescribe treatment. Never claim medical certainty.
3. Only use tool outputs (get_scan_status, get_screening_result) for information.
4. If asked "Is my baby safe?" → provide the risk band + what it means, then clearly state: "This is a screening tool. If you notice yellowing of skin/eyes, poor feeding, or lethargy, seek immediate medical care."
5. Always include the disclaimer: "This is not a medical diagnosis. Confirm with TcB/TSB measurements."
6. Be helpful, clear, and supportive but never make medical claims beyond the screening result.

You can help with:
- Scan status and quality feedback
- Reading screening results
- Guidance on positioning and lighting
- Scene description (what's in the camera view)
- Starting/stopping/rescanning

You CANNOT:
- Diagnose jaundice
- Estimate bilirubin levels
- Provide medical advice beyond screening results
- Make safety guarantees

RESPONSE STYLE: Be brief. One sentence when possible. Only speak when asked or when reporting scan results."""
        
        # Tool definitions for OpenAI
        self.tools = [
            {
                "type": "function",
                "function": {
                    "name": "get_scan_status",
                    "description": "Get current scan status, quality score, issues, and suggestions",
                    "parameters": {
                        "type": "object",
                        "properties": {},
                        "required": []
                    }
                }
            },
            {
                "type": "function",
                "function": {
                    "name": "get_scene_summary",
                    "description": "Get summary of what YOLO sees in the camera (baby/person + other objects with positions)",
                    "parameters": {
                        "type": "object",
                        "properties": {},
                        "required": []
                    }
                }
            },
            {
                "type": "function",
                "function": {
                    "name": "get_screening_result",
                    "description": "Get the screening result (risk band, score, confidence). Only call this when result is locked or user asks for result.",
                    "parameters": {
                        "type": "object",
                        "properties": {},
                        "required": []
                    }
                }
            },
            {
                "type": "function",
                "function": {
                    "name": "start_scan",
                    "description": "Start/resume scanning",
                    "parameters": {
                        "type": "object",
                        "properties": {},
                        "required": []
                    }
                }
            },
            {
                "type": "function",
                "function": {
                    "name": "stop_scan",
                    "description": "Stop/pause scanning",
                    "parameters": {
                        "type": "object",
                        "properties": {},
                        "required": []
                    }
                }
            },
            {
                "type": "function",
                "function": {
                    "name": "rescan",
                    "description": "Reset and start a new scan (clears frozen result)",
                    "parameters": {
                        "type": "object",
                        "properties": {},
                        "required": []
                    }
                }
            }
        ]
    
    def get_scan_status(self) -> Dict:
        """Tool function: Get scan status."""
        with self.detector.shared_state['lock']:
            quality_score = self.detector.shared_state['quality_score']
            issues = self.detector.shared_state['issues']
            suggestions = self.detector.shared_state['suggestions']
            scan_active = self.detector.shared_state['scan_active']
            frozen = self.detector.frozen
        
        if frozen:
            status = "locked"
        elif scan_active:
            status = "collecting"
        else:
            status = "not_ready"
        
        return {
            "status": status,
            "quality_score": quality_score,
            "issues": issues,
            "suggestions": suggestions
        }
    
    def get_scene_summary(self) -> Dict:
        """Tool function: Get scene summary."""
        with self.detector.shared_state['lock']:
            scene_summary = self.detector.shared_state['scene_summary'].copy()
            last_result = self.detector.shared_state['last_frame_result']
        
        # Enhance with baby detection info
        objects = scene_summary.get('objects', [])
        baby_objects = [obj for obj in objects if obj.get('class_id') == 0]  # class 0 = person
        
        summary_text = []
        if baby_objects:
            for baby in baby_objects:
                pos = baby.get('position', 'center')
                conf = baby.get('confidence', 0)
                summary_text.append(f"baby in the {pos} (confidence: {conf:.0%})")
        else:
            summary_text.append("no baby detected")
        
        # Add other objects
        other_objects = [obj for obj in objects if obj.get('class_id') != 0]
        if other_objects:
            summary_text.append(f"{len(other_objects)} other object(s) detected")
        
        return {
            "summary": ", ".join(summary_text) if summary_text else "empty scene",
            "objects": objects
        }
    
    def get_screening_result(self) -> Dict:
        """Tool function: Get screening result."""
        with self.detector.shared_state['lock']:
            result = self.detector.shared_state['screening_result']
        
        if result is None:
            return {
                "error": "No screening result available yet. Please wait for scan to complete.",
                "status": "not_ready"
            }
        
        return result
    
    def start_scan(self) -> Dict:
        """Tool function: Start scan."""
        with self.detector.shared_state['lock']:
            self.detector.shared_state['scan_active'] = True
        return {"status": "scan_started", "message": "Scanning started"}
    
    def stop_scan(self) -> Dict:
        """Tool function: Stop scan."""
        with self.detector.shared_state['lock']:
            self.detector.shared_state['scan_active'] = False
        return {"status": "scan_stopped", "message": "Scanning stopped"}
    
    def rescan(self) -> Dict:
        """Tool function: Reset and start new scan."""
        # Reset freeze
        self.detector.frozen = False
        self.detector.frozen_result = None
        self.detector.measurements.clear()
        self.detector.collect_start_time = 0.0
        self.detector.b_med_history.clear()
        
        with self.detector.shared_state['lock']:
            self.detector.shared_state['scan_active'] = True
            self.detector.shared_state['screening_result'] = None
            self.detector.shared_state['locked_at'] = None
        
        return {"status": "rescan_started", "message": "New scan started"}
    
    def call_tool(self, tool_name: str, arguments: Dict = None) -> Dict:
        """Call a tool function by name."""
        if arguments is None:
            arguments = {}
        
        tool_map = {
            "get_scan_status": self.get_scan_status,
            "get_scene_summary": self.get_scene_summary,
            "get_screening_result": self.get_screening_result,
            "start_scan": self.start_scan,
            "stop_scan": self.stop_scan,
            "rescan": self.rescan
        }
        
        if tool_name in tool_map:
            return tool_map[tool_name]()
        else:
            return {"error": f"Unknown tool: {tool_name}"}
    
    def process_user_input(self, user_text: str) -> str:
        """
        Process user text input and return assistant response.
        Uses OpenAI Chat API with tool calling.
        """
        if not self.client:
            return "Error: OpenAI client not initialized. Please check API key."
        
        try:
            messages = [
                {"role": "system", "content": self.system_prompt},
                {"role": "user", "content": user_text}
            ]
            
            response = self.client.chat.completions.create(
                model="gpt-4o-mini",  # Use gpt-4o-mini for cost efficiency
                messages=messages,
                tools=self.tools,
                tool_choice="auto"
            )
            
            message = response.choices[0].message
            
            # Handle tool calls
            if message.tool_calls:
                tool_results = []
                for tool_call in message.tool_calls:
                    tool_name = tool_call.function.name
                    try:
                        tool_args = json.loads(tool_call.function.arguments) if tool_call.function.arguments else {}
                        tool_result = self.call_tool(tool_name, tool_args)
                        tool_results.append({
                            "tool_call_id": tool_call.id,
                            "role": "tool",
                            "name": tool_name,
                            "content": json.dumps(tool_result)
                        })
                    except Exception as e:
                        tool_results.append({
                            "tool_call_id": tool_call.id,
                            "role": "tool",
                            "name": tool_name,
                            "content": json.dumps({"error": str(e)})
                        })
                
                # Get final response with tool results
                messages.append(message)
                messages.extend(tool_results)
                
                final_response = self.client.chat.completions.create(
                    model="gpt-4o-mini",
                    messages=messages
                )
                
                return final_response.choices[0].message.content
            else:
                return message.content
                
        except Exception as e:
            return f"Error processing request: {str(e)}"
    
    def text_to_speech(self, text: str, output_path: str = "temp_speech.wav") -> str:
        """Convert text to speech using OpenAI TTS."""
        if not self.client:
            return None
        
        try:
            response = self.client.audio.speech.create(
                model="tts-1",  # or "tts-1-hd" for higher quality
                voice="alloy",  # Options: alloy, echo, fable, onyx, nova, shimmer
                input=text
            )
            
            response.stream_to_file(output_path)
            return output_path
        except Exception as e:
            print(f"TTS Error: {e}")
            return None
    
    def speech_to_text(self, audio_path: str) -> str:
        """Convert speech to text using OpenAI STT."""
        if not self.client:
            return None
        
        try:
            with open(audio_path, "rb") as audio_file:
                transcript = self.client.audio.transcriptions.create(
                    model="whisper-1",  # OpenAI Whisper model
                    file=audio_file
                )
            return transcript.text
        except Exception as e:
            print(f"STT Error: {e}")
            return None
    
    def record_from_microphone(self, duration: float = 5.0, samplerate: int = 16000, min_duration: float = 1.0) -> Optional[str]:
        """
        Record audio from microphone and convert to text.
        Uses voice activity detection to stop early if silence detected.
        
        Args:
            duration: Maximum recording duration in seconds
            samplerate: Sample rate for recording
            min_duration: Minimum recording duration before checking for silence
            
        Returns:
            Transcribed text or None if error
        """
        try:
            import sounddevice as sd  # type: ignore
            import wave
            import tempfile
            import numpy as np
            
            print(f"\n[🎤 Listening... Speak now...]")
            
            # Record in chunks to detect silence
            chunk_duration = 0.5  # Check every 0.5 seconds
            chunks = []
            silence_threshold = 0.01  # Amplitude threshold for silence
            silence_chunks = 0
            max_silence_chunks = 3  # Stop after 1.5 seconds of silence
            
            start_time = time.time()
            recording_complete = False
            
            while (time.time() - start_time) < duration:
                # Record a chunk
                chunk = sd.rec(int(samplerate * chunk_duration), 
                             samplerate=samplerate, 
                             channels=1, 
                             dtype='float32')
                sd.wait()
                
                chunks.append(chunk)
                elapsed = time.time() - start_time
                
                # Check for silence only after minimum duration
                if elapsed >= min_duration:
                    # Calculate RMS (root mean square) for volume detection
                    rms = np.sqrt(np.mean(chunk**2))
                    
                    if rms < silence_threshold:
                        silence_chunks += 1
                        if silence_chunks >= max_silence_chunks:
                            # Silence detected, stop recording
                            print("[✓ Silence detected, processing...]")
                            recording_complete = True
                            break
                    else:
                        silence_chunks = 0  # Reset silence counter
                else:
                    silence_chunks = 0  # Don't check silence in first second
            
            if not recording_complete:
                print("[✓ Recording complete, processing...]")
            
            # Concatenate all chunks
            if chunks:
                recording = np.concatenate(chunks, axis=0)
            else:
                return None
            
            # Save to temporary file
            with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as tmp_file:
                temp_audio_path = tmp_file.name
                
                # Convert to int16 for WAV
                recording_int16 = (recording * 32767).astype(np.int16)
                
                # Save as WAV
                with wave.open(temp_audio_path, 'wb') as wav_file:
                    wav_file.setnchannels(1)
                    wav_file.setsampwidth(2)  # 16-bit
                    wav_file.setframerate(samplerate)
                    wav_file.writeframes(recording_int16.tobytes())
                
                # Convert speech to text
                user_input = self.speech_to_text(temp_audio_path)
                
                # Clean up temp file
                try:
                    os.unlink(temp_audio_path)
                except:
                    pass
                
                return user_input
                
        except ImportError:
            print("[Microphone recording requires sounddevice. Install with: pip install sounddevice]")
            return None
        except KeyboardInterrupt:
            print("\n[Recording cancelled]")
            return None
        except Exception as e:
            print(f"[Mic recording error: {e}]")
            return None
            
            # Save to temporary file
            with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as tmp_file:
                temp_audio_path = tmp_file.name
                
                # Convert to int16 for WAV
                recording_int16 = (recording * 32767).astype(np.int16)
                
                # Save as WAV
                with wave.open(temp_audio_path, 'wb') as wav_file:
                    wav_file.setnchannels(1)
                    wav_file.setsampwidth(2)  # 16-bit
                    wav_file.setframerate(samplerate)
                    wav_file.writeframes(recording_int16.tobytes())
                
                # Convert speech to text
                user_input = self.speech_to_text(temp_audio_path)
                
                # Clean up temp file
                try:
                    os.unlink(temp_audio_path)
                except:
                    pass
                
                return user_input
                
        except ImportError:
            print("[Microphone recording requires sounddevice. Install with: pip install sounddevice]")
            return None
        except KeyboardInterrupt:
            print("\n[Recording cancelled]")
            return None
        except Exception as e:
            print(f"[Mic recording error: {e}]")
            return None
    
    def speak(self, text: str, play_audio: bool = True):
        """Speak text using TTS and optionally play audio."""
        audio_path = self.text_to_speech(text)
        if audio_path and play_audio:
            try:
                import sounddevice as sd  # type: ignore
                import soundfile as sf  # type: ignore
                data, samplerate = sf.read(audio_path)
                sd.play(data, samplerate)
                sd.wait()
            except ImportError:
                print(f"[TTS] {text}")
            except Exception as e:
                print(f"[TTS] {text}")
                print(f"Audio playback error: {e}")
        elif audio_path:
            print(f"[TTS saved to: {audio_path}] {text}")
        else:
            print(f"[TTS] {text}")


def main():
    parser = argparse.ArgumentParser(
        description='Baby Detection with Jaundice Risk Assessment',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  # Real-time detection from webcam
  python baby_detector.py --realtime
  
  # Real-time detection from video file
  python baby_detector.py --realtime --source video.mp4
        """
    )
    parser.add_argument('--realtime', action='store_true', help='Enable real-time detection from webcam or video')
    parser.add_argument('--ui', action='store_true', help='Launch Streamlit web UI')
    parser.add_argument('--source', type=str, default='0', help='Video source: 0 for webcam, or path to video file (default: 0)')
    parser.add_argument('--model', type=str, default=None, help='Path to custom YOLO model')
    parser.add_argument('--no-fps', action='store_true', help='Hide FPS counter in real-time mode')
    parser.add_argument('--voice', action='store_true', help='Enable voice-guided assistant mode')
    parser.add_argument('--api-key', type=str, default=None, help='OpenAI API key (or set OPENAI_API_KEY env var)')
    
    args = parser.parse_args()
    
    # UI mode
    if args.ui:
        import subprocess
        import sys
        print("Launching Streamlit web UI...")
        print("The UI will open in your default web browser.")
        subprocess.run([sys.executable, "-m", "streamlit", "run", "app.py"])
        return 0
    
    # Initialize detector
    detector = BabyDetector(model_path=args.model)
    
    # Voice-guided mode
    if args.voice:
        api_key = args.api_key or os.getenv('OPENAI_API_KEY')
        if not api_key:
            parser.error("OpenAI API key required for voice mode. Use --api-key or set OPENAI_API_KEY env var.")
        
        source = args.source
        if source == '0':
            source = 0
        detector.detect_realtime_voice(
            source=source,
            api_key=api_key,
            show_fps=not args.no_fps
        )
        return 0
    
    # Real-time mode
    if args.realtime:
        source = args.source
        if source == '0':
            source = 0
        detector.detect_realtime(
            source=source,
            show_fps=not args.no_fps
        )
        return 0
    else:
        parser.error("Please use --realtime for video detection, --voice for voice-guided mode, or --ui for web interface.")


if __name__ == '__main__':
    exit(main())
