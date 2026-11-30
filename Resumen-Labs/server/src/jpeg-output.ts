/** JPEG requires full-range YUV; output threading must follow the input. */
export const JPEG_OUTPUT_ARGS=['-c:v','mjpeg','-pix_fmt','yuvj420p','-threads:v','1','-q:v','3'] as const;
