"""
Streamlit Web UI for Baby Detection with Jaundice Risk Assessment
"""

import streamlit as st
import cv2  # type: ignore
import numpy as np
from PIL import Image, ImageOps
from baby_detector import BabyDetector
import io
import time

# Page config
st.set_page_config(
    page_title="Baby Jaundice Risk Assessment",
    page_icon="👶",
    layout="wide"
)

# Initialize detector (cached to avoid reloading)
@st.cache_resource
def load_detector():
    """Load the BabyDetector model (cached for performance)"""
    detector = BabyDetector()
    # Disable freeze for single image processing
    detector.freeze_enabled = False
    # Reset all freeze-related state
    detector.frozen = False
    detector.frozen_result = None
    detector.measurements.clear()
    detector.collect_start_time = 0.0
    return detector

# Title and description
st.title("👶 Baby Jaundice Risk Assessment")
st.markdown("""
This tool uses AI to detect babies in images and assess jaundice risk by analyzing sclera (eye whites) color.
**⚠️ Important:** This is not a medical diagnosis. Always confirm with professional medical testing (TcB/TSB).
""")

# Sidebar
st.sidebar.header("Settings")
st.sidebar.markdown("---")

# Mode selection
mode = st.sidebar.radio(
    "Select Input Mode",
    ["📷 Upload Image", "📹 Webcam"],
    index=0
)

# Initialize detector
with st.spinner("Loading AI models... This may take a moment on first run."):
    detector = load_detector()

st.sidebar.markdown("---")
st.sidebar.markdown("### ℹ️ How it works")
st.sidebar.markdown("""
1. **Baby Detection**: Uses YOLO11 to detect babies in the image
2. **Face Analysis**: Uses MediaPipe to detect facial landmarks
3. **Sclera Analysis**: Analyzes eye whites for yellowing (jaundice indicator)
4. **Risk Assessment**: Classifies risk as Low, Moderate, or High
""")

st.sidebar.markdown("### 📋 Tips for best results")
st.sidebar.markdown("""
- Use clear, well-lit images
- Baby's face should be clearly visible
- Eyes should be open and visible
- Neutral lighting works best
- Close-up face shots give better results
""")

# Main content area
if mode == "📷 Upload Image":
    st.header("Upload an Image")
    
    # Add a button to clear cache if needed
    if st.button("🔄 Clear Cache & Reset", help="Click if you see stuck messages"):
        st.cache_resource.clear()
        st.rerun()
    
    uploaded_file = st.file_uploader(
        "Choose an image file",
        type=['jpg', 'jpeg', 'png', 'bmp'],
        help="Upload a photo of a baby to analyze"
    )
    
    if uploaded_file is not None:
        # Read image
        image = Image.open(uploaded_file)
        
        # Fix image orientation based on EXIF data (handles rotated phone photos)
        try:
            # ImageOps.exif_transpose automatically rotates based on EXIF orientation
            image = ImageOps.exif_transpose(image)
        except (AttributeError, KeyError, TypeError, Exception):
            # No EXIF data or can't process it, continue with original
            pass
        
        # Convert to RGB if needed (handles RGBA, P, etc.)
        if image.mode != 'RGB':
            image = image.convert('RGB')
        image_np = np.array(image)
        
        # Convert RGB to BGR for OpenCV
        if len(image_np.shape) == 3 and image_np.shape[2] == 3:
            image_bgr = cv2.cvtColor(image_np, cv2.COLOR_RGB2BGR)
        elif len(image_np.shape) == 2:
            # Grayscale image - convert to BGR
            image_bgr = cv2.cvtColor(image_np, cv2.COLOR_GRAY2BGR)
        else:
            image_bgr = image_np
        
        # Display original image
        col1, col2 = st.columns(2)
        
        with col1:
            st.subheader("Original Image")
            st.image(image, width='stretch')
        
        # Process image - reset detector state first to avoid freeze logic
        # Force reset all state to ensure clean processing
        detector.frozen = False
        detector.frozen_result = None
        detector.measurements.clear()
        detector.collect_start_time = 0.0
        detector.freeze_enabled = False  # Ensure freeze is disabled
        
        with st.spinner("Analyzing image..."):
            processed_image, result = detector.process_image(image_bgr)
            
            # Ensure result message doesn't contain "Collecting" text
            if result.get('message', '').startswith('Collecting'):
                result['message'] = 'Analysis complete'
        
        # Convert BGR back to RGB for display
        if processed_image is not None:
            processed_image_rgb = cv2.cvtColor(processed_image, cv2.COLOR_BGR2RGB)
            
            with col2:
                st.subheader("Analysis Result")
                st.image(processed_image_rgb, width='stretch')
        
        # Display results
        st.markdown("---")
        st.header("📊 Detection Results")
        
        if result['has_baby']:
            st.success(f"✅ Baby detected! (Confidence: {result['baby_confidence']:.2%})")
            
            # Sclera analysis results
            if result.get('sclera_analysis'):
                sclera = result['sclera_analysis']
                
                if sclera.get('valid'):
                    risk_band = sclera['risk_band']
                    b_med = sclera.get('b_med', 0)
                    
                    # Color-coded risk display
                    if risk_band == 'Low':
                        st.success(f"🟢 **Risk Level: {risk_band}**")
                        st.info(f"**b* value:** {b_med:.2f} (Low yellowing detected)")
                    elif risk_band == 'Moderate':
                        st.warning(f"🟡 **Risk Level: {risk_band}**")
                        st.info(f"**b* value:** {b_med:.2f} (Moderate yellowing detected)")
                    else:
                        st.error(f"🔴 **Risk Level: {risk_band}**")
                        st.info(f"**b* value:** {b_med:.2f} (High yellowing detected)")
                    
                    # Additional details
                    with st.expander("📋 Detailed Analysis"):
                        st.write(f"**Sclera Pixels Analyzed:** {sclera.get('pixel_count', 'N/A')}")
                        st.write(f"**Lightness (L):** {sclera.get('L_mean', 'N/A'):.1f}")
                        st.write(f"**Color Saturation (a):** {sclera.get('a_mean', 'N/A'):.1f}")
                        st.write(f"**Yellowing (b*):** {b_med:.2f}")
                        st.write(f"**Message:** {sclera.get('message', 'N/A')}")
                else:
                    st.warning(f"⚠️ {sclera.get('message', 'Unable to analyze sclera')}")
            else:
                st.info("ℹ️ Face detected but sclera analysis not available. Ensure eyes are clearly visible.")
        else:
            st.error("❌ No baby detected in the image.")
            
            # Show debug information
            if result.get('debug_info'):
                debug = result['debug_info']
                with st.expander("🔍 Debug Information", expanded=True):
                    st.write(f"**Confidence threshold used:** {debug.get('confidence_threshold_used', 0.20):.2f}")
                    
                    # Show person detections first
                    person_count = debug.get('person_count', 0)
                    if person_count > 0:
                        st.warning(f"⚠️ **Found {person_count} person detection(s) but confidence was too low!**")
                        max_conf = debug.get('max_person_confidence', 0)
                        st.write(f"**Highest person confidence:** {max_conf:.2%}")
                        st.write(f"**Required confidence:** {debug.get('confidence_threshold_used', 0.20):.2%}")
                        st.info("💡 **Tip:** The person was detected but with low confidence. The image might be blurry, dark, or the person is too small.")
                    
                    all_detections = debug.get('all_detections', [])
                    if all_detections:
                        st.write(f"**Total detections found:** {len(all_detections)}")
                        st.write("**All detected objects:**")
                        for cls_id, conf in all_detections[:10]:  # Show first 10
                            class_name = "Person" if cls_id == 0 else f"Class {cls_id}"
                            st.write(f"- {class_name}: {conf:.2%} confidence")
                    else:
                        st.write("**No detections found** - YOLO didn't detect any objects in the image")
            
            # Show specific advice based on what was detected
            person_count = debug.get('person_count', 0)
            if person_count == 0 and len(debug.get('all_detections', [])) > 0:
                st.warning("""
                **⚠️ Issue Found:** YOLO detected objects in the image, but no person/baby was detected.
                
                **Possible reasons:**
                - The baby/person might be too small in the image
                - The baby might be partially hidden or in an unusual pose
                - The image might need better lighting or clarity
                - Try a closer shot with the baby's full body or face clearly visible
                """)
            else:
                st.info("**Tips to improve detection:**")
                st.markdown("""
                - Ensure the baby is clearly visible in the image
                - Use good lighting
                - Make sure the baby's face/body is not too small
                - Try a different angle or closer shot
                - Check that the image is not too blurry
                - Ensure the baby is facing the camera
                """)
        
        # Medical disclaimer
        st.markdown("---")
        st.warning("""
        **⚠️ Medical Disclaimer:**
        This tool is for informational purposes only and is not a substitute for professional medical advice, 
        diagnosis, or treatment. Always seek the advice of qualified health providers with any questions you 
        may have regarding a medical condition. The jaundice risk assessment should be confirmed with 
        professional medical testing (Transcutaneous Bilirubin - TcB or Total Serum Bilirubin - TSB).
        """)
        
        # Download processed image
        if processed_image is not None:
            st.markdown("---")
            # Convert to PIL for download
            processed_pil = Image.fromarray(processed_image_rgb)
            buf = io.BytesIO()
            processed_pil.save(buf, format='PNG')
            buf.seek(0)
            
            st.download_button(
                label="📥 Download Processed Image",
                data=buf,
                file_name="baby_analysis_result.png",
                mime="image/png"
            )

elif mode == "📹 Webcam":
    st.header("Webcam Detection")
    st.info("Webcam mode is available in the command-line interface. Use: `python baby_detector.py --realtime`")
    st.markdown("""
    For real-time webcam detection, please use the command-line interface:
    
    ```bash
    python baby_detector.py --realtime
    ```
    
    The web UI currently supports image upload for detailed analysis.
    """)

# Footer
st.markdown("---")
st.markdown(
    "<div style='text-align: center; color: gray;'>"
    "Baby Jaundice Risk Assessment Tool | Powered by YOLO11 & MediaPipe"
    "</div>",
    unsafe_allow_html=True
)
