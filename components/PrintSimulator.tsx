
import React, { useRef, useMemo, useEffect } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, Center, useTexture, Environment } from '@react-three/drei';
import * as THREE from 'three';
import { PrintConfig } from '../types';

interface SceneProps {
  rgbUrl: string;
  metalnessMapUrl: string | null;
  roughnessMapUrl: string | null;
  clearcoatMapUrl: string | null;
  bumpMapUrl: string | null;
  processedColorUrl: string | null;
  config: PrintConfig;
  aspectRatio: number;
  exposure: number;
  isPaperPreview: boolean;
}

// Separate component to reactively update scene globals
const SceneUpdater: React.FC<{ exposure: number, envIntensity: number }> = ({ exposure, envIntensity }) => {
  const { gl, scene } = useThree();
  useEffect(() => {
    gl.toneMappingExposure = exposure;
    scene.environmentIntensity = envIntensity;
  }, [exposure, envIntensity, gl, scene]);
  return null;
};

// Component to handle LDR (JPG/PNG) Environment Maps
const LDREnvironment: React.FC<{ url: string }> = ({ url }) => {
    const texture = useTexture(url);
    useMemo(() => {
        texture.mapping = THREE.EquirectangularReflectionMapping;
        texture.colorSpace = THREE.SRGBColorSpace;
    }, [texture]);
    return <Environment map={texture} background={false} blur={0.6} />;
};

// Component to handle HDR (HDR/EXR) Environment Maps
const HDREnvironment: React.FC<{ url: string }> = ({ url }) => {
    return <Environment files={url} background={false} blur={0.6} />;
};

// Wrapper to decide which loader to use based on file extension in URL hash
const CustomEnvironment: React.FC<{ url: string }> = ({ url }) => {
    const isHDR = useMemo(() => {
        return url.toLowerCase().includes('.hdr') || url.toLowerCase().includes('.exr');
    }, [url]);

    if (isHDR) return <HDREnvironment url={url} />;
    return <LDREnvironment url={url} />;
};

const PrintMesh: React.FC<SceneProps> = ({ 
  rgbUrl, 
  metalnessMapUrl, 
  roughnessMapUrl, 
  clearcoatMapUrl,
  bumpMapUrl,
  processedColorUrl,
  config, 
  aspectRatio, 
  isPaperPreview
}) => {
  // Use processed color map (Foil composite) if available, otherwise original RGB
  const activeColorUrl = processedColorUrl || rgbUrl;
  
  // Load main color texture
  const colorMap = useTexture(activeColorUrl);
  
  // Load generated maps if available
  const metalMap = useTexture(metalnessMapUrl || rgbUrl); 
  const roughMap = useTexture(roughnessMapUrl || rgbUrl);
  const coatMap = useTexture(clearcoatMapUrl || rgbUrl);
  const bumpMap = useTexture(bumpMapUrl || rgbUrl);

  const materialRef = useRef<THREE.MeshPhysicalMaterial>(null);

  useMemo(() => {
    // Texture encoding updates
    colorMap.colorSpace = THREE.SRGBColorSpace;
    colorMap.anisotropy = 16;
    
    // Ensure generated data maps are treated as linear data (no gamma)
    metalMap.colorSpace = THREE.NoColorSpace;
    roughMap.colorSpace = THREE.NoColorSpace;
    coatMap.colorSpace = THREE.NoColorSpace;
    bumpMap.colorSpace = THREE.NoColorSpace;
  }, [colorMap, metalMap, roughMap, coatMap, bumpMap]);

  const hasVarnish = !!clearcoatMapUrl;
  const hasBump = !!bumpMapUrl;
  const hasFoil = !!processedColorUrl; 
  const useMaps = !isPaperPreview || hasVarnish || hasFoil;

  // Clearcoat Logic
  let clearcoatValue = 0.0;
  if (hasVarnish) {
      clearcoatValue = 1.0;
  } else if (!isPaperPreview) {
      clearcoatValue = config.inkGlossiness;
  }

  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} castShadow={false} receiveShadow>
      {/* Width fixed to 10, Height derived from aspect ratio */}
      <planeGeometry args={[10, 10 / aspectRatio]} /> 
      <meshPhysicalMaterial
        key={`${isPaperPreview}-${activeColorUrl}`} // Force recreation when inputs change significantly
        ref={materialRef}
        map={colorMap}
        
        // Maps
        metalnessMap={useMaps ? metalMap : null}
        roughnessMap={useMaps ? roughMap : null}
        clearcoatMap={hasVarnish ? coatMap : null}
        
        // Bump Map (Varnish + Foil)
        bumpMap={hasBump ? bumpMap : null}
        // VarnishBump slider controls the intensity. Default to 0.02
        bumpScale={hasBump ? (config.varnishBump || 0.02) : 0}

        // Factors
        // If Paper Preview: We force 0.0 Metalness. 
        // EXCEPTION: If we have Foil (indicated by processedColorUrl), Foil is metal even on paper.
        metalness={(!isPaperPreview || hasFoil) && useMaps ? 1.0 : 0.0} 
        
        // Roughness: 
        roughness={useMaps ? 1.0 : config.paperRoughness}
        
        clearcoat={clearcoatValue}
        clearcoatRoughness={0.1} 
        
        // Lower reflectivity for matte paper look
        reflectivity={isPaperPreview ? 0.2 : 0.5} 
        
        // Standard EnvMap Intensity (Global controlled by Scene)
        envMapIntensity={1.0}
      />
    </mesh>
  );
};

interface SimulatorProps {
  rgbUrl: string | null;
  metalnessMapUrl: string | null;
  roughnessMapUrl: string | null;
  clearcoatMapUrl: string | null;
  bumpMapUrl: string | null;
  processedColorUrl: string | null;
  config: PrintConfig;
  aspectRatio: number;
  exposure: number;
  isPaperPreview: boolean;
  envMapUrl: string | null; // Added prop
}

const PrintSimulator: React.FC<SimulatorProps> = ({ 
    rgbUrl, 
    metalnessMapUrl, 
    roughnessMapUrl, 
    clearcoatMapUrl,
    bumpMapUrl,
    processedColorUrl,
    config, 
    aspectRatio,
    exposure,
    isPaperPreview,
    envMapUrl // Added
}) => {
  if (!rgbUrl) {
    return (
      <div className="flex items-center justify-center h-full text-gray-500 bg-gray-950">
        <p>Загрузите макет (RGB), чтобы начать 3D симуляцию</p>
      </div>
    );
  }

  return (
    <div className="w-full h-full relative" style={{ backgroundColor: config.backgroundColor }}>
      {/* Use LinearToneMapping for 1:1 color accuracy (like Photoshop), avoiding Filmic desaturation */}
      <Canvas 
        shadows 
        camera={{ position: [0, 15, 10], fov: 45 }}
        gl={{ toneMapping: THREE.LinearToneMapping }}
      >
        <SceneUpdater 
            exposure={config.toneMappingExposure || 1.0} 
            envIntensity={config.exposure} 
        />
        
        <color attach="background" args={[config.backgroundColor]} />
        
        {/* Manual Lighting Setup - Optimized for RGB viewing */}
        {/* High ambient light to show original colors clearly without harsh shadows */}
        <ambientLight intensity={1.2} />
        {/* Directional light for bump map highlights, reduced intensity to prevent washout */}
        <directionalLight 
            position={[5, 10, 7.5]} 
            intensity={1.0} 
            castShadow={false} 
        />
        {/* Rim Light for back lighting edges/foil */}
        <directionalLight 
            position={[-5, 5, -5]} 
            intensity={0.8} 
            castShadow={false} 
        />
        
        <OrbitControls makeDefault minPolarAngle={0} maxPolarAngle={Math.PI / 2.2} />
        
        {/* Center the model explicitly */}
        <Center top>
          <PrintMesh 
            rgbUrl={rgbUrl} 
            metalnessMapUrl={metalnessMapUrl} 
            roughnessMapUrl={roughnessMapUrl}
            clearcoatMapUrl={clearcoatMapUrl}
            bumpMapUrl={bumpMapUrl}
            processedColorUrl={processedColorUrl}
            config={config}
            aspectRatio={aspectRatio}
            exposure={exposure}
            isPaperPreview={isPaperPreview}
          />
        </Center>
        
        {/* Environment Switcher */}
        {envMapUrl ? (
             <CustomEnvironment url={envMapUrl} />
        ) : (
             <Environment preset="warehouse" background={false} blur={0.6} />
        )}
      </Canvas>
      
      {/* HUD overlay for material status */}
      <div className="absolute top-4 left-4 bg-black/50 backdrop-blur-md p-2 rounded text-xs text-white pointer-events-none">
        <div>Разрешение: 4K</div>
        <div>Материал: {isPaperPreview ? 'Стандартная бумага' : 'Металл + Белила (Композит)'}</div>
        {clearcoatMapUrl && <div className="text-indigo-300">Вкл: Выборочный лак</div>}
        {processedColorUrl && <div className="text-yellow-300">Вкл: Тиснение ({config.foilColor === 'gold' ? 'Золото' : 'Серебро'})</div>}
        <div>Пропорции: {aspectRatio.toFixed(2)}</div>
      </div>
    </div>
  );
};

export default PrintSimulator;
