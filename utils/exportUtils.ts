import { PrintConfig } from '../types';

/**
 * Helper to convert an image URL (Blob or Data URL) to a Base64 string.
 */
const urlToBase64 = async (url: string): Promise<string> => {
  if (url.startsWith('data:')) return url;

  const response = await fetch(url);
  const blob = await response.blob();
  
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
};

/**
 * Generates a complete HTML string containing a Three.js scene.
 */
export const generateStandaloneHtml = async (
  rgbUrl: string,
  metalnessMapUrl: string | null,
  roughnessMapUrl: string | null,
  clearcoatMapUrl: string | null,
  bumpMapUrl: string | null,
  processedColorUrl: string | null,
  config: PrintConfig,
  aspectRatio: number,
  isPaperPreview: boolean
): Promise<string> => {
  
  // 1. Prepare Textures
  
  // If we have a processed color map (from foil), we MUST use it as the main texture
  const activeColorUrl = processedColorUrl || rgbUrl;
  const colorBase64 = await urlToBase64(activeColorUrl);
  
  const hasVarnish = !!clearcoatMapUrl;
  const hasFoil = !!processedColorUrl;
  const shouldLoadMaps = !isPaperPreview || hasVarnish || hasFoil;

  const metalBase64 = (shouldLoadMaps && metalnessMapUrl) ? await urlToBase64(metalnessMapUrl) : null;
  const roughBase64 = (shouldLoadMaps && roughnessMapUrl) ? await urlToBase64(roughnessMapUrl) : null;
  const coatBase64 = (hasVarnish && clearcoatMapUrl) ? await urlToBase64(clearcoatMapUrl) : null;
  const bumpBase64 = (bumpMapUrl) ? await urlToBase64(bumpMapUrl) : null;

  // Determine Clearcoat Value logic for string interpolation
  let clearcoatValStr = '0.0';
  if (hasVarnish) {
      clearcoatValStr = '1.0';
  } else if (!isPaperPreview) {
      clearcoatValStr = `${config.inkGlossiness}`;
  }

  // Calculate Environment Intensity for Export
  // Directly use the user slider value for consistency with Preview
  const exportEnvIntensity = config.exposure;
  
  // Calculate Exposure
  const finalExposure = config.toneMappingExposure || 1.0;

  // 2. Construct the HTML
  return `<!DOCTYPE html>
<html lang="ru">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>MetalPrint 3D Экспорт</title>
    <style>
        body { margin: 0; overflow: hidden; background-color: ${config.backgroundColor}; font-family: sans-serif; }
        #info {
            position: absolute; top: 10px; left: 10px;
            color: white; background: rgba(0,0,0,0.5);
            padding: 10px; border-radius: 4px; pointer-events: none;
        }
        canvas { display: block; }
    </style>
    <!-- Import Maps for Three.js -->
    <script type="importmap">
        {
            "imports": {
                "three": "https://unpkg.com/three@0.160.0/build/three.module.js",
                "three/addons/": "https://unpkg.com/three@0.160.0/examples/jsm/"
            }
        }
    </script>
</head>
<body>
    <div id="info">
        <strong>MetalPrint Просмотр</strong><br>
        ЛКМ: Вращение<br>
        ПКМ: Панорама<br>
        Скролл: Масштаб
        ${isPaperPreview ? '<br><span style="color:#aaa; font-size:0.8em">(Режим: Бумага)</span>' : ''}
        ${hasFoil ? `<br><span style="color:${config.foilColor === 'gold' ? 'gold' : 'silver'}; font-size:0.8em">(Тиснение: ${config.foilColor === 'gold' ? 'Золото' : 'Серебро'})</span>` : ''}
    </div>
    <script type="module">
        import * as THREE from 'three';
        import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
        import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

        // --- Configuration ---
        const config = ${JSON.stringify(config)};
        const aspectRatio = ${aspectRatio};
        const isPaperPreview = ${isPaperPreview};
        const hasFoil = ${hasFoil};
        
        // --- Scene Setup ---
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(config.backgroundColor);
        // Sync environment intensity with Preview
        scene.environmentIntensity = ${exportEnvIntensity};
        
        const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
        camera.position.set(0, 15, 10);
        scene.add(camera);

        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        renderer.setSize(window.innerWidth, window.innerHeight);
        renderer.setPixelRatio(window.devicePixelRatio);
        // Switched to LinearToneMapping for accurate RGB representation
        renderer.toneMapping = THREE.LinearToneMapping;
        renderer.toneMappingExposure = ${finalExposure};
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.shadowMap.enabled = true; 
        document.body.appendChild(renderer.domElement);

        // --- Controls ---
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.minPolarAngle = 0;
        controls.maxPolarAngle = Math.PI / 2.2;

        // --- Lighting & Environment ---
        // 1. Environment (Warehouse for high contrast)
        new RGBELoader()
            .setPath('https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/')
            .load('empty_warehouse_01_1k.hdr', function (texture) {
                texture.mapping = THREE.EquirectangularReflectionMapping;
                scene.environment = texture;
            }, undefined, function(err) {
                console.warn("Failed to load environment map", err);
            });

        // 2. Ambient Light (Base fill)
        const ambientLight = new THREE.AmbientLight(0xffffff, 1.2);
        scene.add(ambientLight);

        // 3. Directional Light (Main Key Light)
        const dirLight = new THREE.DirectionalLight(0xffffff, 1.0);
        dirLight.position.set(5, 10, 7.5);
        dirLight.castShadow = false;
        scene.add(dirLight);

        // 4. Rim Light (Back Light for Edges/Foil Shine)
        const rimLight = new THREE.DirectionalLight(0xffffff, 0.8);
        rimLight.position.set(-5, 5, -5);
        rimLight.castShadow = false;
        scene.add(rimLight);

        // --- Materials & Textures ---
        const textureLoader = new THREE.TextureLoader();
        
        const colorTex = textureLoader.load('${colorBase64}');
        colorTex.colorSpace = THREE.SRGBColorSpace;
        colorTex.anisotropy = 16;

        const metalTex = ${metalBase64 ? `textureLoader.load('${metalBase64}')` : 'null'};
        const roughTex = ${roughBase64 ? `textureLoader.load('${roughBase64}')` : 'null'};
        const coatTex = ${coatBase64 ? `textureLoader.load('${coatBase64}')` : 'null'};
        const bumpTex = ${bumpBase64 ? `textureLoader.load('${bumpBase64}')` : 'null'};

        if(metalTex) metalTex.colorSpace = THREE.NoColorSpace;
        if(roughTex) roughTex.colorSpace = THREE.NoColorSpace;
        if(coatTex) coatTex.colorSpace = THREE.NoColorSpace;
        if(bumpTex) bumpTex.colorSpace = THREE.NoColorSpace;

        const geometry = new THREE.PlaneGeometry(10, 10 / aspectRatio);
        const material = new THREE.MeshPhysicalMaterial({
            map: colorTex,
            metalnessMap: metalTex || null,
            roughnessMap: roughTex || null,
            clearcoatMap: coatTex || null,

            // Bump Map (Varnish + Foil)
            bumpMap: bumpTex || null,
            bumpScale: (bumpTex) ? (config.varnishBump || 0.02) : 0,
            
            // Metalness Logic:
            metalness: ${(!isPaperPreview || hasFoil) && metalnessMapUrl ? '1.0' : '0.0'},
            
            // Roughness Logic: 
            roughness: ${(shouldLoadMaps && roughnessMapUrl) ? '1.0' : config.paperRoughness},
            
            clearcoat: ${clearcoatValStr},
            clearcoatRoughness: 0.1,
            reflectivity: ${isPaperPreview ? '0.2' : '0.5'},
            
            envMapIntensity: 1.0, 
            
            side: THREE.DoubleSide
        });

        const mesh = new THREE.Mesh(geometry, material);
        mesh.rotation.x = -Math.PI / 2;
        mesh.castShadow = false; 
        mesh.receiveShadow = false; 
        scene.add(mesh);

        function animate() {
            requestAnimationFrame(animate);
            controls.update();
            renderer.render(scene, camera);
        }
        
        window.addEventListener('resize', () => {
            camera.aspect = window.innerWidth / window.innerHeight;
            camera.updateProjectionMatrix();
            renderer.setSize(window.innerWidth, window.innerHeight);
        }, false);

        animate();
    </script>
</body>
</html>`;
};