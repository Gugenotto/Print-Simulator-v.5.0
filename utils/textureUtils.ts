
import { PrintConfig } from '../types';

/**
 * Loads an image from a URL.
 */
const loadImage = (src: string): Promise<HTMLImageElement> => {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "Anonymous";
        img.src = src;
        img.onload = () => resolve(img);
        img.onerror = (e) => reject(e);
    });
};

/**
 * Resizes an image file to a base64 string with a maximum width.
 * Optimized for AI analysis payloads.
 */
export const resizeImageToBase64 = async (file: File, maxWidth: number = 1024): Promise<string> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = (event) => {
            const img = new Image();
            img.src = event.target?.result as string;
            img.onload = () => {
                let width = img.width;
                let height = img.height;
                
                if (width > maxWidth) {
                    height = Math.round(height * (maxWidth / width));
                    width = maxWidth;
                }
                
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                if (ctx) {
                    ctx.drawImage(img, 0, 0, width, height);
                    // Use JPEG for analysis to save bandwidth, 0.7 quality is sufficient for layout analysis
                    resolve(canvas.toDataURL('image/jpeg', 0.7)); 
                } else {
                    reject(new Error("Could not get canvas context"));
                }
            };
            img.onerror = reject;
        };
        reader.onerror = reject;
    });
};

interface TextureMapsResult {
    metalnessMap: string;
    roughnessMap: string;
    clearcoatMap: string | null;
    bumpMap: string | null;
    processedColorMap: string | null; // Composite color map including Foil
}

/**
 * Processes texture maps including White Ink, Spot Varnish, and Foil Stamping.
 */
export const processTextureMaps = async (
    rgbSrc: string | null,
    whiteSrc: string | null,
    varnishSrc: string | null,
    foilSrc: string | null,
    config: PrintConfig,
    isPaperMode: boolean,
    targetWidth: number = 1024,
    targetHeight: number = 1024
  ): Promise<TextureMapsResult> => {
    
    // Load all available images
    const [rgbImg, whiteImg, varnishImg, foilImg] = await Promise.all([
        rgbSrc ? loadImage(rgbSrc) : Promise.resolve(null),
        whiteSrc ? loadImage(whiteSrc) : Promise.resolve(null),
        varnishSrc ? loadImage(varnishSrc) : Promise.resolve(null),
        foilSrc ? loadImage(foilSrc) : Promise.resolve(null)
    ]);

    const width = rgbImg?.width || whiteImg?.width || foilImg?.width || targetWidth;
    const height = rgbImg?.height || whiteImg?.height || foilImg?.height || targetHeight;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    
    if (!ctx) throw new Error("Could not get canvas context");

    // 1. Get Data Arrays
    const getData = (img: HTMLImageElement | null): Uint8ClampedArray | null => {
        if (!img) return null;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        return ctx.getImageData(0, 0, width, height).data;
    };

    const whiteData = getData(whiteImg);
    const varnishData = getData(varnishImg);
    const foilData = getData(foilImg);
    const rgbData = getData(rgbImg);

    // Initialize Output Arrays
    const length = width * height * 4;
    const metalnessOut = new Uint8ClampedArray(length);
    const roughnessOut = new Uint8ClampedArray(length);
    const clearcoatOut = varnishImg ? new Uint8ClampedArray(length) : null;
    // We always need a bump map if there is Foil or Varnish
    const bumpOut = (varnishImg || foilImg) ? new Uint8ClampedArray(length) : null;
    // We need a new color map if Foil is present to composite the gold/silver color
    const colorOut = foilImg ? new Uint8ClampedArray(length) : null;

    // Config Values (0-255)
    const metalRoughVal = Math.floor(Math.min(1, Math.max(0, config.metalRoughness)) * 255);
    const paperRoughVal = Math.floor(Math.min(1, Math.max(0, config.paperRoughness)) * 255);
    
    // Varnish is super smooth
    const varnishRoughVal = 5; 
    
    // Foil Config
    // FIX: Set to ~38 (0.15). User requested 0.15 roughness for embossing.
    const foilRoughVal = 38; 

    // Heights for Bump Map (0-255)
    // 0 = Deepest, 255 = Highest
    const PAPER_LEVEL = 128;   // Base Level
    const FOIL_LEVEL = 40;     // Indented / Debossed (Lower than paper)
    const VARNISH_LEVEL = 255; // Raised (Highest)

    // Foil Colors (Optimized for RGB Visualization)
    // Gold: #bda963 -> [189, 169, 99]
    const goldColor = [189, 169, 99]; 
    // Silver: Neutral -> [220, 220, 220] (Pure gray, no tint)
    const silverColor = [220, 220, 220]; 

    for (let i = 0; i < length; i += 4) {
        // --- 1. Analyze Inputs ---
        
        // White Ink: Black(0)=Ink, White(255)=Metal. 
        const whiteInput = whiteData ? whiteData[i] : 255; 
        
        // Calculate Foil Alpha (Soft Edge Support)
        // Black(0) = Foil. White(255) = No Foil.
        const foilVal = foilData ? foilData[i] : 255;
        let foilAlpha = 0;
        if (foilVal < 250) {
            foilAlpha = 1.0 - (foilVal / 255.0);
            // Smoothstep for sharper but smooth edges
            foilAlpha = foilAlpha * foilAlpha * (3 - 2 * foilAlpha);
        }

        // Calculate Varnish Alpha
        const varnishVal = varnishData ? varnishData[i] : 255;
        let varnishAlpha = 0;
        if (varnishVal < 250) {
            varnishAlpha = 1.0 - (varnishVal / 255.0);
        }

        // --- 2. Calculate Base Values (Paper vs Metal) ---
        let baseRoughness, baseMetalness;

        if (isPaperMode) {
             // Paper Mode: Substrate is Paper.
             baseRoughness = paperRoughVal;
             baseMetalness = 0;
        } else {
             // Metal Mode: Substrate is Metal, masked by Ink.
             const normWhite = whiteInput / 255; // 0=Ink, 1=Metal
             baseRoughness = paperRoughVal * (1 - normWhite) + metalRoughVal * normWhite;
             baseMetalness = whiteInput; 
        }

        // --- 3. Composite Layers (Base -> Foil -> Varnish) ---

        // --- Metalness ---
        // Start with base metalness
        let m = baseMetalness;
        // Foil overrides base.
        // FIX: Set to 240 (~0.94). High metalness for strong reflections.
        m = m * (1 - foilAlpha) + 240 * foilAlpha;
        
        const finalMetalness = m;

        // --- Roughness ---
        let r = baseRoughness;
        // Foil roughness
        r = r * (1 - foilAlpha) + foilRoughVal * foilAlpha;
        // Varnish roughness (super smooth) - sits on top
        r = r * (1 - varnishAlpha) + varnishRoughVal * varnishAlpha;

        const finalRoughness = r;

        // --- Bump / Height ---
        let b = PAPER_LEVEL;
        
        // Foil Indentation (Mix towards FOIL_LEVEL)
        b = b * (1 - foilAlpha) + FOIL_LEVEL * foilAlpha;
        
        // Varnish Raised (Mix towards VARNISH_LEVEL)
        b = b * (1 - varnishAlpha) + VARNISH_LEVEL * varnishAlpha;
        
        const finalBump = b;

        // --- Color Compositing ---
        if (colorOut && rgbData) {
            const rIn = rgbData[i];
            const gIn = rgbData[i+1];
            const bIn = rgbData[i+2];

            const targetColor = config.foilColor === 'gold' ? goldColor : silverColor;

            // Blend Foil Color
            // When foilAlpha is 1, we see pure gold/silver.
            const rFoil = rIn * (1 - foilAlpha) + targetColor[0] * foilAlpha;
            const gFoil = gIn * (1 - foilAlpha) + targetColor[1] * foilAlpha;
            const bFoil = bIn * (1 - foilAlpha) + targetColor[2] * foilAlpha;

            colorOut[i] = rFoil;
            colorOut[i+1] = gFoil;
            colorOut[i+2] = bFoil;
            colorOut[i+3] = 255;
        }

        // --- Clearcoat Map ---
        if (clearcoatOut) {
            // Clearcoat map is simple opacity of the varnish layer
            clearcoatOut[i] = varnishAlpha * 255;
            clearcoatOut[i+1] = varnishAlpha * 255;
            clearcoatOut[i+2] = varnishAlpha * 255;
            clearcoatOut[i+3] = 255;
        }

        // Assign Final Values
        metalnessOut[i] = finalMetalness;
        metalnessOut[i+1] = finalMetalness;
        metalnessOut[i+2] = finalMetalness;
        metalnessOut[i+3] = 255;

        roughnessOut[i] = finalRoughness;
        roughnessOut[i+1] = finalRoughness;
        roughnessOut[i+2] = finalRoughness;
        roughnessOut[i+3] = 255;

        if (bumpOut) {
            bumpOut[i] = finalBump;
            bumpOut[i+1] = finalBump;
            bumpOut[i+2] = finalBump;
            bumpOut[i+3] = 255;
        }
    }

    // Helper to create Data URL
    const createMapUrl = (data: Uint8ClampedArray | null) => {
        if (!data) return null;
        const mapCanvas = document.createElement('canvas');
        mapCanvas.width = width;
        mapCanvas.height = height;
        const mapCtx = mapCanvas.getContext('2d');
        mapCtx?.putImageData(new ImageData(data, width, height), 0, 0);
        return mapCanvas.toDataURL();
    };

    return {
        metalnessMap: createMapUrl(metalnessOut)!,
        roughnessMap: createMapUrl(roughnessOut)!,
        clearcoatMap: createMapUrl(clearcoatOut),
        bumpMap: createMapUrl(bumpOut),
        processedColorMap: createMapUrl(colorOut)
    };
  };
