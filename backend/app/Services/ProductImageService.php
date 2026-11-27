<?php

namespace App\Services;

use App\Exceptions\InvalidProductImageException;
use finfo;
use GdImage;
use Illuminate\Http\UploadedFile;
use Throwable;

class ProductImageService
{
    private const MAX_SOURCE_DIMENSION = 6000;

    private const MAX_SOURCE_PIXELS = 20_000_000;

    private const MAX_STORED_DIMENSION = 1600;

    private const JPEG_QUALITY = 85;

    private const WEBP_QUALITY = 85;

    private const PNG_COMPRESSION = 6;

    /**
     * @return array{contents: string, extension: string, width: int, height: int}
     */
    public function normalize(UploadedFile $image): array
    {
        if (! $image->isValid()) {
            throw new InvalidProductImageException('La photo du produit est corrompue.');
        }

        $path = $image->getRealPath();

        if (! is_string($path) || ! is_readable($path)) {
            throw new InvalidProductImageException('La photo du produit est inaccessible.');
        }

        $contents = file_get_contents($path);

        if (! is_string($contents) || $contents === '') {
            throw new InvalidProductImageException('La photo du produit est vide.');
        }

        $mimeType = (new finfo(FILEINFO_MIME_TYPE))->buffer($contents);

        $format = match ($mimeType) {
            'image/jpeg' => 'jpeg',
            'image/png' => 'png',
            'image/webp' => 'webp',
            default => throw new InvalidProductImageException('La photo doit être au format JPEG, PNG ou WebP.'),
        };

        $size = @getimagesizefromstring($contents);

        if (! is_array($size) || (int) ($size[0] ?? 0) < 1 || (int) ($size[1] ?? 0) < 1) {
            throw new InvalidProductImageException('La photo du produit est illisible ou corrompue.');
        }

        $width = (int) $size[0];
        $height = (int) $size[1];

        if (
            $width > self::MAX_SOURCE_DIMENSION
            || $height > self::MAX_SOURCE_DIMENSION
            || $width * $height > self::MAX_SOURCE_PIXELS
        ) {
            throw new InvalidProductImageException('Les dimensions de la photo sont trop importantes.');
        }

        $source = @imagecreatefromstring($contents);

        if (! $source instanceof GdImage) {
            throw new InvalidProductImageException('La photo du produit est illisible ou corrompue.');
        }

        $oriented = $this->applyExifOrientation($source, $image, $format);
        $stored = $this->resizeForCatalogue($oriented);
        $storedWidth = imagesx($stored);
        $storedHeight = imagesy($stored);

        ob_start();

        $encoded = match ($format) {
            'jpeg' => imagejpeg($stored, null, self::JPEG_QUALITY),
            'png' => imagepng($stored, null, self::PNG_COMPRESSION),
            'webp' => imagewebp($stored, null, self::WEBP_QUALITY),
        };

        $bytes = ob_get_clean();

        imagedestroy($stored);

        if ($encoded !== true || ! is_string($bytes) || $bytes === '') {
            throw new InvalidProductImageException('La photo n’a pas pu être normalisée.');
        }

        return [
            'contents' => $bytes,
            'extension' => $format === 'jpeg' ? 'jpg' : $format,
            'width' => $storedWidth,
            'height' => $storedHeight,
        ];
    }

    private function applyExifOrientation(GdImage $source, UploadedFile $image, string $format): GdImage
    {
        if ($format !== 'jpeg' || ! function_exists('exif_read_data')) {
            return $source;
        }

        try {
            $metadata = @exif_read_data($image->getRealPath());
        } catch (Throwable) {
            return $source;
        }

        if (! is_array($metadata)) {
            return $source;
        }

        $orientation = (int) ($metadata['Orientation'] ?? 0);

        return match ($orientation) {
            2 => $this->flip($source, IMG_FLIP_HORIZONTAL),
            3 => $this->rotate($source, 180),
            4 => $this->flip($source, IMG_FLIP_VERTICAL),
            5 => $this->rotate($this->flip($source, IMG_FLIP_HORIZONTAL), 90),
            6 => $this->rotate($source, -90),
            7 => $this->rotate($this->flip($source, IMG_FLIP_HORIZONTAL), -90),
            8 => $this->rotate($source, 90),
            default => $source,
        };
    }

    private function flip(GdImage $image, int $mode): GdImage
    {
        if (! imageflip($image, $mode)) {
            throw new InvalidProductImageException('La photo n’a pas pu être orientée.');
        }

        return $image;
    }

    private function rotate(GdImage $image, int $degrees): GdImage
    {
        $rotated = @imagerotate($image, $degrees, 0);

        if (! $rotated instanceof GdImage) {
            throw new InvalidProductImageException('La photo n’a pas pu être orientée.');
        }

        imagedestroy($image);

        return $rotated;
    }

    private function resizeForCatalogue(GdImage $source): GdImage
    {
        $width = imagesx($source);
        $height = imagesy($source);
        $ratio = min(
            1,
            self::MAX_STORED_DIMENSION / $width,
            self::MAX_STORED_DIMENSION / $height,
        );

        if ($ratio >= 1) {
            $this->preserveAlpha($source);

            return $source;
        }

        $targetWidth = max(1, (int) round($width * $ratio));
        $targetHeight = max(1, (int) round($height * $ratio));
        $target = imagecreatetruecolor($targetWidth, $targetHeight);

        if (! $target instanceof GdImage) {
            throw new InvalidProductImageException('La photo n’a pas pu être redimensionnée.');
        }

        $this->preserveAlpha($target);
        imagefill($target, 0, 0, imagecolorallocatealpha($target, 255, 255, 255, 127));

        if (! imagecopyresampled($target, $source, 0, 0, 0, 0, $targetWidth, $targetHeight, $width, $height)) {
            imagedestroy($target);
            throw new InvalidProductImageException('La photo n’a pas pu être redimensionnée.');
        }

        imagedestroy($source);

        return $target;
    }

    private function preserveAlpha(GdImage $image): void
    {
        imagealphablending($image, false);
        imagesavealpha($image, true);
    }
}
