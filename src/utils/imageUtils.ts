/**
 * Image processing utilities for Member Profile Photos
 * Validates file size, MIME type, decodes safely, and center-crops/resizes to 512x512 square format.
 */

export interface ProcessedImageResult {
  dataUri: string; // Base64 data URI ready for preview & upload
  width: number;
  height: number;
  sizeBytes: number;
  format: 'image/webp' | 'image/jpeg';
}

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp'];
const TARGET_SIZE = 512;

/**
 * Validates and optimizes an image File.
 * Performs MIME validation, byte limit check, image decode verification,
 * and 1:1 center-crop resize to 512x512.
 */
export async function processMemberPhotoFile(file: File): Promise<ProcessedImageResult> {
  // 1. Validate file existence
  if (!file) {
    throw new Error('No file provided.');
  }

  // 2. Validate original size (≤ 5 MB)
  if (file.size > MAX_FILE_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(`Image size (${sizeMb} MB) exceeds maximum allowed 5 MB limit. Please select a smaller photo.`);
  }

  // 3. Validate MIME type or valid image extension (mobile phone cameras might report image/jpg or empty on some devices)
  const normalizedType = (file.type || '').toLowerCase();
  const fileName = (file.name || '').toLowerCase();
  const hasValidExt = /\.(jpe?g|png|webp)$/i.test(fileName);

  if (!ALLOWED_MIME_TYPES.includes(normalizedType) && !(hasValidExt && normalizedType === '')) {
    throw new Error('Unsupported image format. Please select a JPEG, PNG, or WebP photo.');
  }

  // 4. Read file into object URL and decode via Image element to verify valid image data
  return new Promise<ProcessedImageResult>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        // Center crop to 1:1 square aspect ratio
        const srcWidth = img.naturalWidth || img.width;
        const srcHeight = img.naturalHeight || img.height;

        if (!srcWidth || !srcHeight) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Invalid image dimensions. Please select another image.'));
          return;
        }

        const cropSize = Math.min(srcWidth, srcHeight);
        const cropX = (srcWidth - cropSize) / 2;
        const cropY = (srcHeight - cropSize) / 2;

        // Render onto 512x512 canvas
        const canvas = document.createElement('canvas');
        canvas.width = TARGET_SIZE;
        canvas.height = TARGET_SIZE;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Unable to initialize image processor context.'));
          return;
        }

        // Smooth high quality rendering
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        // Draw center-cropped square
        ctx.drawImage(
          img,
          cropX,
          cropY,
          cropSize,
          cropSize,
          0,
          0,
          TARGET_SIZE,
          TARGET_SIZE
        );

        URL.revokeObjectURL(objectUrl);

        // Export as WebP if supported, fallback to JPEG with 88% quality
        let dataUri = canvas.toDataURL('image/webp', 0.88);
        let format: 'image/webp' | 'image/jpeg' = 'image/webp';

        if (!dataUri.startsWith('data:image/webp')) {
          dataUri = canvas.toDataURL('image/jpeg', 0.88);
          format = 'image/jpeg';
        }

        // Approximate size of base64
        const base64Length = dataUri.length - (dataUri.indexOf(',') + 1);
        const approxBytes = Math.round((base64Length * 3) / 4);

        resolve({
          dataUri,
          width: TARGET_SIZE,
          height: TARGET_SIZE,
          sizeBytes: approxBytes,
          format
        });
      } catch (err: any) {
        URL.revokeObjectURL(objectUrl);
        reject(new Error(err?.message || 'Failed to process and optimize image.'));
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Selected file could not be read as a valid image. Please select another photo.'));
    };

    img.src = objectUrl;
  });
}
