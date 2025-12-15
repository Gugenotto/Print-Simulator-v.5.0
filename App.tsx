
import React, { useState, useEffect } from 'react';
import PrintSimulator from './components/PrintSimulator';
import Controls from './components/Controls';
import { PrintConfig, TabView, AnalysisResult } from './types';
import { processTextureMaps, resizeImageToBase64 } from './utils/textureUtils';
import { analyzePrintFeasibility } from './services/geminiService';
import { generateStandaloneHtml } from './utils/exportUtils';

const DEFAULT_CONFIG: PrintConfig = {
  metalness: 1.0,
  roughness: 0.2,
  metalRoughness: 0.35, // Updated to 0.35
  paperRoughness: 1.0,
  inkGlossiness: 0.0,
  exposure: 1.0, // HDRI Intensity
  toneMappingExposure: 0.6, // Updated to 0.6
  backgroundColor: '#0d1117',
  varnishBump: 0.2,
  foilColor: 'gold'
};

function App() {
  const [config, setConfig] = useState<PrintConfig>(DEFAULT_CONFIG);
  
  // File State
  const [rgbFile, setRgbFile] = useState<File | null>(null);
  const [whiteFile, setWhiteFile] = useState<File | null>(null);
  const [varnishFile, setVarnishFile] = useState<File | null>(null);
  const [foilFile, setFoilFile] = useState<File | null>(null);
  
  // Texture URL State
  const [rgbUrl, setRgbUrl] = useState<string | null>(null);
  const [whiteUrl, setWhiteUrl] = useState<string | null>(null);
  const [varnishUrl, setVarnishUrl] = useState<string | null>(null);
  const [foilUrl, setFoilUrl] = useState<string | null>(null);
  const [envMapUrl, setEnvMapUrl] = useState<string | null>(null);
  
  // Generated Maps
  const [metalnessMapUrl, setMetalnessMapUrl] = useState<string | null>(null);
  const [roughnessMapUrl, setRoughnessMapUrl] = useState<string | null>(null);
  const [clearcoatMapUrl, setClearcoatMapUrl] = useState<string | null>(null);
  const [bumpMapUrl, setBumpMapUrl] = useState<string | null>(null);
  const [processedColorUrl, setProcessedColorUrl] = useState<string | null>(null);
  
  const [aspectRatio, setAspectRatio] = useState<number>(10 / 14);
  
  // UI State
  const [isProcessing, setIsProcessing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [activeTab, setActiveTab] = useState<TabView>(TabView.UPLOAD);
  const [isPaperPreview, setIsPaperPreview] = useState(false);
  
  // Analysis State
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);

  // Enforce Paper Mode if no White Ink Mask is present (unless foil is present, foil can be on paper)
  useEffect(() => {
    if (!whiteUrl && !foilUrl) {
      setIsPaperPreview(true);
    }
  }, [whiteUrl, foilUrl]);

  // Handle RGB Upload
  const handleUploadRgb = (file: File) => {
    setRgbFile(file);
    const url = URL.createObjectURL(file);
    setRgbUrl(url);
    setAnalysisResult(null);

    const img = new Image();
    img.onload = () => {
        if (img.height > 0) {
            setAspectRatio(img.width / img.height);
        }
        // Reprocess textures when RGB changes (because Foil composites onto it)
        processTextures(url, whiteUrl, varnishUrl, foilUrl);
    };
    img.src = url;
  };

  // Handle Env Map Upload
  const handleUploadEnvMap = (file: File) => {
    const objectUrl = URL.createObjectURL(file);
    // Append extension to hash so we can detect file type in PrintSimulator
    let extension = file.name.split('.').pop()?.toLowerCase();
    const allowed = ['hdr', 'exr', 'png', 'jpg', 'jpeg', 'webp'];
    if (!extension || !allowed.includes(extension)) {
        extension = 'png'; // Fallback
    }
    const url = `${objectUrl}#.${extension}`;
    setEnvMapUrl(url);
  };

  // Common Processing Logic
  const processTextures = async (cUrl: string | null, wUrl: string | null, vUrl: string | null, fUrl: string | null) => {
      // If no secondary maps, clear everything
      if (!wUrl && !vUrl && !fUrl) {
          setMetalnessMapUrl(null);
          setRoughnessMapUrl(null);
          setClearcoatMapUrl(null);
          setBumpMapUrl(null);
          setProcessedColorUrl(null);
          return;
      }

      setIsProcessing(true);
      try {
        const { metalnessMap, roughnessMap, clearcoatMap, bumpMap, processedColorMap } = await processTextureMaps(
            cUrl,
            wUrl, 
            vUrl,
            fUrl,
            config,
            isPaperPreview
        );
        setMetalnessMapUrl(metalnessMap);
        setRoughnessMapUrl(roughnessMap);
        setClearcoatMapUrl(clearcoatMap);
        setBumpMapUrl(bumpMap);
        setProcessedColorUrl(processedColorMap); // This will be non-null if Foil is used
      } catch (e) {
        console.error("Failed to process textures", e);
      } finally {
        setIsProcessing(false);
      }
  };

  // Handle White Upload
  const handleUploadWhite = async (file: File) => {
    setWhiteFile(file);
    const url = URL.createObjectURL(file);
    setWhiteUrl(url);
    await processTextures(rgbUrl, url, varnishUrl, foilUrl);
  };

  // Handle Varnish Upload
  const handleUploadVarnish = async (file: File) => {
      setVarnishFile(file);
      const url = URL.createObjectURL(file);
      setVarnishUrl(url);
      await processTextures(rgbUrl, whiteUrl, url, foilUrl);
  };

  // Handle Foil Upload
  const handleUploadFoil = async (file: File) => {
      setFoilFile(file);
      const url = URL.createObjectURL(file);
      setFoilUrl(url);
      await processTextures(rgbUrl, whiteUrl, varnishUrl, url);
  };

  // Effect: Debounced regeneration for textures
  useEffect(() => {
    if (!whiteUrl && !varnishUrl && !foilUrl) return;

    const timer = setTimeout(async () => {
        await processTextures(rgbUrl, whiteUrl, varnishUrl, foilUrl);
    }, 800);

    return () => clearTimeout(timer);
  }, [config.paperRoughness, config.metalRoughness, config.foilColor, rgbUrl, whiteUrl, varnishUrl, foilUrl, isPaperPreview]);

  // Handle Export to HTML
  const handleExport = async () => {
    if (!rgbUrl) return;
    setIsExporting(true);
    try {
      const htmlContent = await generateStandaloneHtml(
        rgbUrl, 
        metalnessMapUrl, 
        roughnessMapUrl, 
        clearcoatMapUrl,
        bumpMapUrl,
        processedColorUrl,
        config,
        aspectRatio,
        isPaperPreview
      );
      
      const blob = new Blob([htmlContent], { type: 'text/html' });
      const url = URL.createObjectURL(blob);
      
      const link = document.createElement('a');
      link.href = url;
      link.download = `metal-print-${new Date().getTime()}.html`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      
    } catch (e) {
      console.error("Export failed", e);
      alert("Не удалось экспортировать сцену.");
    } finally {
      setIsExporting(false);
    }
  };

  // Handle AI Analysis
  const handleAnalyze = async () => {
    if (!rgbFile) return;

    setIsAnalyzing(true);
    try {
        // Resize images to reduce token usage and payload size (max 1024px)
        const rgbBase64 = await resizeImageToBase64(rgbFile, 1024);
        
        // If white file exists, use it. Otherwise, reuse RGB if necessary (though logic suggests white mask is needed for true analysis)
        // If we don't have a white mask, passing RGB as the second argument is a fallback.
        const whiteBase64 = whiteFile 
            ? await resizeImageToBase64(whiteFile, 1024) 
            : rgbBase64; 

        const result = await analyzePrintFeasibility(rgbBase64, whiteBase64);
        setAnalysisResult(result);
    } catch (e) {
        console.error("Analysis failed", e);
    } finally {
        setIsAnalyzing(false);
    }
  };

  const handleResetConfig = () => {
    setConfig(DEFAULT_CONFIG);
  };

  return (
    <div className="flex flex-col md:flex-row h-screen w-screen bg-black overflow-hidden">
      {/* 3D Viewport */}
      <div className="flex-1 h-[60vh] md:h-full relative order-2 md:order-1">
        <PrintSimulator 
            rgbUrl={rgbUrl}
            metalnessMapUrl={metalnessMapUrl}
            roughnessMapUrl={roughnessMapUrl}
            clearcoatMapUrl={clearcoatMapUrl}
            bumpMapUrl={bumpMapUrl}
            processedColorUrl={processedColorUrl}
            config={config}
            aspectRatio={aspectRatio}
            exposure={config.exposure} 
            isPaperPreview={isPaperPreview}
            envMapUrl={envMapUrl}
        />
      </div>

      {/* Sidebar Controls */}
      <div className="h-[40vh] md:h-full w-full md:w-96 shrink-0 order-1 md:order-2 z-10">
        <Controls
            config={config}
            setConfig={setConfig}
            onUploadRgb={handleUploadRgb}
            onUploadWhite={handleUploadWhite}
            onUploadVarnish={handleUploadVarnish}
            onUploadFoil={handleUploadFoil}
            onUploadEnvMap={handleUploadEnvMap}
            isProcessing={isProcessing}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            onAnalyze={handleAnalyze}
            isAnalyzing={isAnalyzing}
            analysisResult={analysisResult}
            rgbFileName={rgbFile?.name || null}
            whiteFileName={whiteFile?.name || null}
            varnishFileName={varnishFile?.name || null}
            foilFileName={foilFile?.name || null}
            onExport={handleExport}
            isExporting={isExporting}
            isPaperPreview={isPaperPreview}
            setIsPaperPreview={setIsPaperPreview}
            onReset={handleResetConfig}
        />
      </div>
    </div>
  );
}

export default App;
