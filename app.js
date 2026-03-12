// --- DOM Elements ---
const canvas = document.getElementById('drawing-canvas');
const ctx = canvas.getContext('2d');
const threeContainer = document.getElementById('three-container');
const depthSlider = document.getElementById('depth-slider');
const colorPicker = document.getElementById('color-picker');
const btnClear = document.getElementById('btn-clear');
const btnDownload = document.getElementById('btn-download');
const btnDownloadImg = document.getElementById('btn-download-img');
const btnExportJson = document.getElementById('btn-export-json');
const btnImportJson = document.getElementById('btn-import-json');
const btnImportImg = document.getElementById('btn-import-img'); // New Img Importer

// --- 2D Canvas State ---
let isDrawing = false;
let points2D = []; // Array to store {x, y} coordinates of the drawn path
let currentTexture = null; // Store imported image mapped texture
let textureUVBounds = null; // Mathematical bounds for perfect UV extraction
let currentPath = [];

// Setup Canvas Size dynamically
function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    canvas.width = rect.width;
    canvas.height = rect.height;
}
window.addEventListener('resize', resizeCanvas);
// Call briefly after mount
setTimeout(resizeCanvas, 100);

// --- Drawing Logic ---
function getMousePos(e) {
    const rect = canvas.getBoundingClientRect();
    return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
    };
}

canvas.addEventListener('mousedown', (e) => {
    isDrawing = true;
    points2D = []; // Reset points for new shape
    currentTexture = null;
    textureUVBounds = null; // Clear image map if drawing manually
    const pos = getMousePos(e);
    points2D.push(pos);

    ctx.clearRect(0, 0, canvas.width, canvas.height); // Clear old drawing

    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    ctx.strokeStyle = '#00ff88';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
});

canvas.addEventListener('mousemove', (e) => {
    if (!isDrawing) return;
    const pos = getMousePos(e);
    points2D.push(pos);

    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
});

canvas.addEventListener('mouseup', () => {
    if (!isDrawing) return;
    isDrawing = false;

    // Auto-close the path visually
    if (points2D.length > 2) {
        ctx.lineTo(points2D[0].x, points2D[0].y);
        ctx.stroke();
        ctx.fillStyle = 'rgba(0, 255, 136, 0.1)';
        ctx.fill();

        // Trigger 3D Conversion
        generate3DModelFromPath();
    }
});
canvas.addEventListener('mouseleave', () => isDrawing = false);

// --- Three.js Setup ---
const scene = new THREE.Scene();

// Camera setup
const camera = new THREE.PerspectiveCamera(45, threeContainer.clientWidth / threeContainer.clientHeight, 1, 1000);
camera.position.set(0, 0, 500);

// Renderer setup - preserveDrawingBuffer needs to be true to export Canvas to Image
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(window.devicePixelRatio);
// Defer size setting to mount
setTimeout(() => {
    renderer.setSize(threeContainer.clientWidth, threeContainer.clientHeight);
    camera.aspect = threeContainer.clientWidth / threeContainer.clientHeight;
    camera.updateProjectionMatrix();
}, 200);
threeContainer.appendChild(renderer.domElement);

// Orbit Controls for dragging
const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.05;

// Lighting (Premium studio lighting)
const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
scene.add(ambientLight);

const dirLight1 = new THREE.DirectionalLight(0xffffff, 0.8);
dirLight1.position.set(100, 200, 300);
scene.add(dirLight1);

const dirLight2 = new THREE.DirectionalLight(0xaabbff, 0.5);
dirLight2.position.set(-100, -200, -300);
scene.add(dirLight2);

// The 3D Mesh Reference
let currentMesh = null;
let currentMaterial = new THREE.MeshPhysicalMaterial({
    color: parseInt(colorPicker.value.replace('#', '0x')),
    metalness: 0.1,
    roughness: 0.4,
    clearcoat: 0.8,
    clearcoatRoughness: 0.2
});

// Animation Loop
function animate() {
    requestAnimationFrame(animate);
    controls.update(); // only required if controls.enableDamping or controls.autoRotate are set
    renderer.render(scene, camera);
}
animate();

// Handle Window Resize for 3D
window.addEventListener('resize', () => {
    if (threeContainer.clientWidth === 0) return;
    camera.aspect = threeContainer.clientWidth / threeContainer.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(threeContainer.clientWidth, threeContainer.clientHeight);
});

// --- Core 2D to 3D Conversion Engine ---
function generate3DModelFromPath() {
    if (points2D.length < 3) return;

    // Remove existing mesh
    if (currentMesh) {
        scene.remove(currentMesh);
        currentMesh.geometry.dispose();
    }

    // 1. Create a THREE.Shape from the 2D Points
    const shape = new THREE.Shape();

    // We need to center the geometry so it rotates around its center point
    // Calculate bounding box of 2D points to find the center
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    points2D.forEach(p => {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
    });

    // Canvas X,Y to Three.js Space mapping
    // Note: Canvas Y goes down, Three.js Y goes up. Hence the negative Y.
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    // Apply SplineCurve smoothing to turn jagged pixel stairs into smooth organic curves
    const pts = points2D.map(p => new THREE.Vector2(p.x - centerX, -(p.y - centerY)));
    let smoothPts = pts;
    if (pts.length > 5) {
        // Close the loop effectively for splines by repeating first point
        pts.push(new THREE.Vector2(pts[0].x, pts[0].y));
        const curve = new THREE.SplineCurve(pts);
        // Extract a high resolution smooth curve
        smoothPts = curve.getPoints(Math.max(100, Math.floor(pts.length * 1.5)));
    }

    // Draw the shape normalized to origin
    shape.moveTo(smoothPts[0].x, smoothPts[0].y);
    for (let i = 1; i < smoothPts.length; i++) {
        shape.lineTo(smoothPts[i].x, smoothPts[i].y);
    }

    // 2. Extrude the shape
    const depth = parseInt(depthSlider.value);
    const extrudeSettings = {
        depth: depth,
        bevelEnabled: true,
        bevelSegments: 3,
        steps: 2,
        bevelSize: 2,
        bevelThickness: 2
    };

    try {
        const geometry = new THREE.ExtrudeGeometry(shape, extrudeSettings);

        // Center the geometry's z-axis (depth) too
        geometry.computeBoundingBox();
        const zOffset = -0.5 * (geometry.boundingBox.max.z - geometry.boundingBox.min.z);
        geometry.translate(0, 0, zOffset);

        // --- CUSTOM UV TEXTURE MAPPING FOR IMAGES ---
        if (currentTexture && textureUVBounds) {
            const posAttr = geometry.getAttribute('position');
            const uvAttr = geometry.getAttribute('uv');
            for (let i = 0; i < posAttr.count; i++) {
                const lx = posAttr.getX(i);
                const ly = posAttr.getY(i);

                // Convert back from centered shape space to original sketchpad space
                const canvasX = lx + centerX;
                const canvasY = centerY - ly;

                // Map to UV bounds
                const u = (canvasX - textureUVBounds.minX) / (textureUVBounds.maxX - textureUVBounds.minX);
                const v = 1.0 - ((canvasY - textureUVBounds.minY) / (textureUVBounds.maxY - textureUVBounds.minY));

                uvAttr.setXY(i, u, v);
            }
            uvAttr.needsUpdate = true;

            const frontMat = new THREE.MeshPhysicalMaterial({
                map: currentTexture,
                metalness: 0.1,
                roughness: 0.3,
                transparent: true,
                alphaTest: 0.05,
                side: THREE.DoubleSide
            });

            // Get the current color chosen by the user in the UI panel for the sides
            const sideColor = parseInt(colorPicker.value.replace('#', '0x'));
            const sideMat = new THREE.MeshPhysicalMaterial({
                color: sideColor,
                metalness: 0.1,
                roughness: 0.4,
                clearcoat: 0.8,
                clearcoatRoughness: 0.2
            });

            // ExtrudeGeometry creates Group 0 (front and back caps) and Group 1 (side walls/bevels)
            currentMesh = new THREE.Mesh(geometry, [frontMat, sideMat]);

            // Lighter edges for textured image
            // Deliberately removing the glowing Wireframe Edges for image textures 
            // so the borders look completely natural and clean.

        } else {
            // Standard Solid Color Logic
            currentMesh = new THREE.Mesh(geometry, currentMaterial);

            const edges = new THREE.EdgesGeometry(geometry);
            const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2 }));
            currentMesh.add(line);
        }

        scene.add(currentMesh);

        // Reset Camera
        camera.position.set(0, 0, Math.max(maxX - minX, maxY - minY) * 1.5);
        controls.target.set(0, 0, 0);

    } catch (err) {
        console.warn("Complex Shape Intersection: Could not extrude. Try drawing a simpler closed loop.", err);
        alert("The shape was too complex (lines crossing itself). Try drawing a simple, single outline!");
    }
}

// --- UI Controls Listeners ---
depthSlider.addEventListener('input', () => {
    // Re-generate if a mesh exists
    if (points2D.length > 2) {
        generate3DModelFromPath();
    }
});

colorPicker.addEventListener('input', (e) => {
    currentMaterial.color.set(e.target.value);
});

btnClear.addEventListener('click', () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    points2D = [];
    currentTexture = null;
    textureUVBounds = null;
    if (currentMesh) {
        scene.remove(currentMesh);
        currentMesh.geometry.dispose();
        currentMesh = null;
    }
});

// --- OBJ File Export (Downloadable Models) ---
btnDownload.addEventListener('click', () => {
    if (!currentMesh) {
        alert("Please draw a shape first to generate a model!");
        return;
    }

    const exporter = new THREE.OBJExporter();
    // Export the scene or just the mesh
    const result = exporter.parse(scene);

    // Create a Blob and trigger download artificially
    const blob = new Blob([result], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.style.display = 'none';
    link.href = url;
    link.download = 'Symphony3D_Shape.obj';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
});

// --- Image (PNG) Export ---
btnDownloadImg.addEventListener('click', () => {
    if (!currentMesh) {
        alert("Please draw a shape first to generate an image!");
        return;
    }

    // Force a render to ensure buffer is current
    renderer.render(scene, camera);
    const imageURL = renderer.domElement.toDataURL("image/png");

    const link = document.createElement('a');
    link.style.display = 'none';
    link.href = imageURL;
    link.download = 'Symphony3D_Render.png';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
});

// --- Data Output (JSON Export) ---
btnExportJson.addEventListener('click', () => {
    if (points2D.length < 3) {
        alert("Please draw a closed shape first to save!");
        return;
    }

    const shapeData = {
        name: "Symphony3D Shape",
        version: "1.0",
        extrusionDepth: depthSlider.value,
        color: colorPicker.value,
        points: points2D
    };

    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(shapeData, null, 2));
    const link = document.createElement('a');
    link.style.display = 'none';
    link.href = dataStr;
    link.download = 'Symphony3D_Project.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
});

// --- Data Input (JSON Import) ---
btnImportJson.addEventListener('change', (event) => {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const uploadedData = JSON.parse(e.target.result);

            if (uploadedData.points && Array.isArray(uploadedData.points)) {
                // Clear old canvas data
                ctx.clearRect(0, 0, canvas.width, canvas.height);

                // Override state
                points2D = uploadedData.points;
                if (uploadedData.extrusionDepth) {
                    depthSlider.value = uploadedData.extrusionDepth;
                }
                if (uploadedData.color) {
                    colorPicker.value = uploadedData.color;
                    currentMaterial.color.set(uploadedData.color);
                }

                // Visually redraw the 2D path
                ctx.beginPath();
                ctx.moveTo(points2D[0].x, points2D[0].y);
                ctx.strokeStyle = '#00ff88';
                ctx.lineWidth = 3;
                ctx.lineCap = 'round';
                ctx.lineJoin = 'round';

                for (let i = 1; i < points2D.length; i++) {
                    ctx.lineTo(points2D[i].x, points2D[i].y);
                }

                ctx.lineTo(points2D[0].x, points2D[0].y);
                ctx.stroke();
                ctx.fillStyle = 'rgba(0, 255, 136, 0.1)';
                ctx.fill();

                // Trigger Extrusion
                generate3DModelFromPath();

            } else {
                alert("Invalid JSON format. Cannot load shape.");
            }
        } catch (error) {
            console.error("Error parsing JSON:", error);
            alert("Error parsing JSON file!");
        }

        // Reset file input so same file can be loaded again if needed
        event.target.value = '';
    };
    reader.readAsText(file);
});

// --- Image to 3D Extrusion Engine (Computer Vision) ---

btnImportImg.addEventListener('change', (event) => {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
            // 1. Draw uploaded image to a hidden processing canvas
            const hiddenCanvas = document.createElement('canvas');
            const hCtx = hiddenCanvas.getContext('2d');

            // Scale image down if it's too large to prevent massive lags
            const MAX_DIMENSION = 400;
            let w = img.width;
            let h = img.height;

            if (w > MAX_DIMENSION || h > MAX_DIMENSION) {
                const ratio = Math.min(MAX_DIMENSION / w, MAX_DIMENSION / h);
                w = Math.round(w * ratio);
                h = Math.round(h * ratio);
            }

            hiddenCanvas.width = w;
            hiddenCanvas.height = h;

            // Draw user image onto hidden canvas
            hCtx.drawImage(img, 0, 0, w, h);
            const imageData = hCtx.getImageData(0, 0, w, h);
            const data = imageData.data;

            // Threshold for considering a pixel "solid" vs "background"
            const isSolid = (x, y) => {
                if (x < 0 || x >= w || y < 0 || y >= h) return false;
                const i = (y * w + x) * 4;
                // Alpha threshold (check if not highly transparent) and RGB threshold (check if not pure white background)
                const alpha = data[i + 3];
                const r = data[i], g = data[i + 1], b = data[i + 2];
                if (alpha < 50) return false; // Transparent 
                if (r > 240 && g > 240 && b > 240) return false; // Basically white background
                return true;
            }

            // --- EXTRACT FULL IMAGE AS HIGH-RES 3D TEXTURE ---
            currentTexture = new THREE.Texture(img);
            currentTexture.encoding = 3001; // THREE.sRGBEncoding maps physical color
            currentTexture.minFilter = THREE.LinearFilter; // Smooth out blocky edges
            currentTexture.magFilter = THREE.LinearFilter;
            currentTexture.needsUpdate = true;

            // --- CALCULATE PREDOMINANT COLOR FOR SIDE WALLS ---
            let rSum = 0, gSum = 0, bSum = 0, pixelCount = 0;
            for (let y = 0; y < h; y += 4) { // Sample every 4th pixel for speed
                for (let x = 0; x < w; x += 4) {
                    if (isSolid(x, y)) {
                        const i = (y * w + x) * 4;
                        rSum += data[i];
                        gSum += data[i + 1];
                        bSum += data[i + 2];
                        pixelCount++;
                    }
                }
            }

            if (pixelCount > 0) {
                const avgR = Math.round(rSum / pixelCount);
                const avgG = Math.round(gSum / pixelCount);
                const avgB = Math.round(bSum / pixelCount);
                const rgbToHex = (r, g, b) => '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
                const averageHex = rgbToHex(avgR, avgG, avgB);
                
                // Override user color picker with Image's primary visual tone
                colorPicker.value = averageHex;
                currentMaterial.color.set(averageHex);
            }

            // 2. Perform Intelligent Perimeter Tracing (Contour Tracing)
            // Instead of radial rays which fail on complex wings/concave shapes,
            // we will find the first edge pixel, then walk along the boundary.

            // Find starting pixel (first solid pixel from top-left)
            let startX = -1, startY = -1;
            outerLoop: for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    if (isSolid(x, y)) {
                        startX = x; startY = y;
                        break outerLoop;
                    }
                }
            }

            if (startX === -1) {
                alert("No prominent shape found in image! Make sure it's not fully transparent or white.");
                return;
            }

            // Moore Neighborhood Tracing Algorithm
            let boundaryPoints = [];
            let currentX = startX;
            let currentY = startY;
            // Define 8 directions (clockwise starting from Top-Left)
            const dirs = [
                { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
                { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
                { x: -1, y: 1 }, { x: -1, y: 0 }
            ];
            let dirIndex = 4; // Start looking down-right

            // Safely loop to prevent infinite hangs
            let iterations = 0;
            const MAX_ITER = w * h;

            do {
                boundaryPoints.push({ x: currentX, y: currentY });
                iterations++;

                // Look for the next boundary pixel
                let foundNext = false;
                // Start searching from the pixel "behind" the current direction 
                // (dirIndex - 2 or -3 depending on implementation, here we just sweep 8 sides)
                let searchStart = (dirIndex + 5) % 8;

                for (let i = 0; i < 8; i++) {
                    let checkDir = (searchStart + i) % 8;
                    let nx = currentX + dirs[checkDir].x;
                    let ny = currentY + dirs[checkDir].y;

                    if (isSolid(nx, ny)) {
                        currentX = nx;
                        currentY = ny;
                        dirIndex = checkDir;
                        foundNext = true;
                        break;
                    }
                }

                if (!foundNext) break; // Isolated dot

            } while ((currentX !== startX || currentY !== startY) && iterations < MAX_ITER);

            // Optimize path to avoid rendering 10,000 tiny vertices which crashes Three.js
            // We use a simple decimation keeping every Nth point, plus sharp corner detection
            points2D = [];
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

            const STEP = Math.max(1, Math.floor(boundaryPoints.length / 150)); // Target ~150 smooth pts
            for (let i = 0; i < boundaryPoints.length; i += STEP) {
                let pt = boundaryPoints[i];
                if (pt.x < minX) minX = pt.x;
                if (pt.x > maxX) maxX = pt.x;
                if (pt.y < minY) minY = pt.y;
                if (pt.y > maxY) maxY = pt.y;
            }

            const imgCenterX = (minX + maxX) / 2;
            const imgCenterY = (minY + maxY) / 2;

            const canvasCenterX = canvas.width / 2;
            const canvasCenterY = canvas.height / 2;
            const scale = 1.6; // Make imported item comfortably large

            // Texture bounds strictly mapped to the original image dimensions [0 to w] and [0 to h]
            // instead of clipping to just the contour bounding box. This perfectly aligns the UV.
            textureUVBounds = {
                minX: ((0 - imgCenterX) * scale) + canvasCenterX,
                maxX: ((w - imgCenterX) * scale) + canvasCenterX,
                minY: ((0 - imgCenterY) * scale) + canvasCenterY,
                maxY: ((h - imgCenterY) * scale) + canvasCenterY
            };

            for (let i = 0; i < boundaryPoints.length; i += STEP) {
                points2D.push({
                    x: ((boundaryPoints[i].x - imgCenterX) * scale) + canvasCenterX,
                    y: ((boundaryPoints[i].y - imgCenterY) * scale) + canvasCenterY
                });
            }

            if (points2D.length < 3) {
                alert("Shape too thin or unrecognizable.");
                return;
            }

            // Close loop
            points2D.push({ x: points2D[0].x, y: points2D[0].y });

            // 3. Draw the newly generated silhouette to the main Sketchpad
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            ctx.beginPath();
            ctx.moveTo(points2D[0].x, points2D[0].y);
            ctx.strokeStyle = '#ffaa00'; // special color for image imported shapes
            ctx.lineWidth = 3;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';

            for (let i = 1; i < points2D.length; i++) {
                ctx.lineTo(points2D[i].x, points2D[i].y);
            }
            ctx.stroke();
            ctx.fillStyle = 'rgba(255, 170, 0, 0.1)';
            ctx.fill();

            // 4. Send the new array into the 3D engine!
            generate3DModelFromPath();

        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);

    // Reset file input
    event.target.value = '';
});


