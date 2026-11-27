<?php

namespace App\Http\Resources;

use App\Models\Product;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Facades\Storage;

/**
 * Représentation publique d'un produit du catalogue.
 *
 * @mixin Product
 */
class ProductResource extends JsonResource
{
    /**
     * Transformer the resource into an array.
     *
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'sku' => $this->sku,
            'name' => $this->name,
            'category' => $this->whenLoaded('category', fn () => [
                'id' => $this->category->id,
                'name' => $this->category->name,
            ]),
            'unit' => $this->whenLoaded('unit', fn () => [
                'id' => $this->unit->id,
                'name' => $this->unit->name,
                'symbol' => $this->unit->symbol,
            ]),
            'purchase_price' => $this->when(
                (bool) $request->user()?->hasAnyRole(['Admin', 'Gérant']),
                fn () => $this->purchase_price,
            ),
            'sale_price' => $this->sale_price,
            'stock_quantity' => $this->stock_quantity,
            'min_stock_alert' => $this->min_stock_alert,
            'is_active' => $this->is_active,
            'is_low_stock' => $this->stock_quantity <= $this->min_stock_alert,
            'image_url' => $this->imageUrl($this->image_path),
            'created_at' => $this->created_at?->toIso8601String(),
            'updated_at' => $this->updated_at?->toIso8601String(),
        ];
    }

    private function imageUrl(?string $imagePath): ?string
    {
        if ($imagePath === null) {
            return null;
        }

        $path = parse_url(Storage::disk('public')->url($imagePath), PHP_URL_PATH);

        return is_string($path) ? $path : null;
    }
}
