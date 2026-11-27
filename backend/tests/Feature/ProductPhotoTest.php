<?php

namespace Tests\Feature;

use App\Exceptions\InvalidProductImageException;
use App\Models\Category;
use App\Models\Product;
use App\Models\Unit;
use App\Models\User;
use App\Services\ProductImageService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Mockery;
use PHPUnit\Framework\Attributes\TestWith;
use RuntimeException;
use Spatie\Permission\Models\Role;
use Tests\TestCase;

class ProductPhotoTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @param  array<string, mixed>  $overrides
     * @return array<string, mixed>
     */
    private function productPayload(array $overrides = []): array
    {
        return array_merge([
            'name' => 'Perceuse à percussion',
            'sku' => 'PHOTO-0001',
            'category_id' => Category::factory()->create()->id,
            'unit_id' => Unit::factory()->create()->id,
            'purchase_price' => 45000,
            'sale_price' => 67500,
            'stock_quantity' => 8,
            'min_stock_alert' => 2,
        ], $overrides);
    }

    private function authenticate(): User
    {
        $role = Role::firstOrCreate([
            'name' => 'Admin',
            'guard_name' => 'web',
        ]);
        $user = User::factory()->create();
        $user->assignRole($role);
        Sanctum::actingAs($user);

        return $user;
    }

    private function jpegWithOrientation(int $orientation, int $width = 120, int $height = 80): UploadedFile
    {
        $image = imagecreatetruecolor($width, $height);
        $red = imagecolorallocate($image, 255, 0, 0);
        imagefilledrectangle($image, 0, 0, 9, 9, $red);

        ob_start();
        imagejpeg($image, null, 100);
        $bytes = ob_get_clean();
        imagedestroy($image);

        if (! is_string($bytes)) {
            throw new RuntimeException('JPEG de test illisible.');
        }

        return UploadedFile::fake()->createWithContent(
            'oriented.jpg',
            $this->insertExifOrientation($bytes, $orientation),
        );
    }

    private function insertExifOrientation(string $jpeg, int $orientation): string
    {
        $tiff = 'II'."\x2a\x00"."\x08\x00\x00\x00"
            .pack('v', 1)
            .pack('v', 0x0112).pack('v', 3).pack('V', 1).pack('v', $orientation)."\x00\x00"
            .pack('V', 0);
        $payload = "Exif\x00\x00".$tiff;
        $segment = "\xff\xe1".pack('n', strlen($payload) + 2).$payload;

        return substr($jpeg, 0, 2).$segment.substr($jpeg, 2);
    }

    private function transparentPng(): UploadedFile
    {
        $image = imagecreatetruecolor(40, 40);
        imagealphablending($image, false);
        imagesavealpha($image, true);
        imagefill($image, 0, 0, imagecolorallocatealpha($image, 255, 255, 255, 127));
        imagefilledrectangle($image, 0, 0, 9, 9, imagecolorallocate($image, 220, 30, 30));

        ob_start();
        imagepng($image);
        $bytes = ob_get_clean();
        imagedestroy($image);

        return UploadedFile::fake()->createWithContent('transparent.png', (string) $bytes);
    }

    private function dimensionsOf(string $contents): array
    {
        $size = getimagesizefromstring($contents);

        if (! is_array($size)) {
            throw new RuntimeException('Photo normalisee illisible.');
        }

        return [(int) $size[0], (int) $size[1]];
    }

    #[TestWith(['photo.jpg'])]
    #[TestWith(['photo.png'])]
    #[TestWith(['photo.webp'])]
    public function test_creates_a_product_with_an_uploaded_photo(string $fileName): void
    {
        $this->authenticate();
        Storage::fake('public');

        $response = $this->post('/api/products', array_merge($this->productPayload(), [
            'image' => UploadedFile::fake()->image($fileName),
        ]));

        $response->assertCreated();

        $product = Product::query()->findOrFail($response->json('data.id'));

        $this->assertStringStartsWith('products/', $product->image_path);
        $this->assertSame('/storage/'.$product->image_path, $response->json('data.image_url'));
        $this->assertStringNotContainsString('localhost', $response->getContent() ?? '');
        Storage::disk('public')->assertExists($product->image_path);
    }

    public function test_rejects_a_photo_larger_than_two_megabytes(): void
    {
        $this->authenticate();
        Storage::fake('public');

        $response = $this->post('/api/products', array_merge($this->productPayload(), [
            'image' => UploadedFile::fake()->image('too-large.jpg')->size(2049),
        ]));

        $response->assertUnprocessable()
            ->assertJsonValidationErrors('image')
            ->assertJsonPath('errors.image.0', 'La photo ne peut pas dépasser 2 Mo.');

        $this->assertDatabaseCount('products', 0);
        Storage::disk('public')->assertDirectoryEmpty('products');
    }

    public function test_creates_a_product_without_a_photo(): void
    {
        $this->authenticate();
        Storage::fake('public');

        $response = $this->post('/api/products', $this->productPayload());

        $response->assertCreated()
            ->assertJsonPath('data.image_url', null);

        $this->assertNull(Product::query()->findOrFail($response->json('data.id'))->image_path);
        Storage::disk('public')->assertDirectoryEmpty('products');
    }

    public function test_updates_a_product_without_changing_its_photo(): void
    {
        $this->authenticate();
        Storage::fake('public');
        Storage::disk('public')->put('products/old.jpg', 'ancienne photo');

        $product = Product::factory()->create([
            'name' => 'Avant',
            'image_path' => 'products/old.jpg',
        ]);

        $response = $this->putJson("/api/products/{$product->id}", ['name' => 'Après']);

        $response->assertOk()
            ->assertJsonPath('data.image_url', '/storage/products/old.jpg');

        $this->assertSame('products/old.jpg', $product->fresh()->image_path);
        $this->assertSame('Après', $product->fresh()->name);
        Storage::disk('public')->assertExists('products/old.jpg');
    }

    public function test_replaces_a_product_photo_and_deletes_the_previous_file(): void
    {
        $this->authenticate();
        Storage::fake('public');
        Storage::disk('public')->put('products/old.jpg', 'ancienne photo');

        $product = Product::factory()->create(['image_path' => 'products/old.jpg']);

        $response = $this->put("/api/products/{$product->id}", [
            'name' => 'Perceuse photo remplacée',
            'image' => UploadedFile::fake()->image('new.jpg'),
        ]);

        $response->assertOk();

        $imagePath = $product->fresh()->image_path;

        $this->assertNotSame('products/old.jpg', $imagePath);
        $this->assertStringStartsWith('products/', $imagePath);
        $this->assertSame('/storage/'.$imagePath, $response->json('data.image_url'));
        Storage::disk('public')->assertExists($imagePath);
        Storage::disk('public')->assertMissing('products/old.jpg');
    }

    public function test_failed_photo_replacement_keeps_the_previous_photo(): void
    {
        $this->authenticate();
        Storage::fake('public');
        Storage::disk('public')->put('products/old.jpg', 'ancienne photo');

        $product = Product::factory()->create([
            'name' => 'Avant',
            'image_path' => 'products/old.jpg',
        ]);

        $realDisk = Storage::disk('public');
        $brokenDisk = Mockery::mock($realDisk)->makePartial();
        $brokenDisk->shouldReceive('put')->andThrow(new RuntimeException('Stockage indisponible'));
        Storage::shouldReceive('disk')->with('public')->andReturn($brokenDisk);

        $response = $this->put("/api/products/{$product->id}", [
            'name' => 'Après',
            'image' => UploadedFile::fake()->image('new.jpg'),
        ]);

        $response->assertStatus(500);

        $this->assertSame('products/old.jpg', $product->fresh()->image_path);
        $this->assertSame('Avant', $product->fresh()->name);
        $realDisk->assertExists('products/old.jpg');
        $realDisk->assertCount('products', 1);
    }

    public function test_cleanup_failure_after_a_successful_update_does_not_turn_the_response_into_a_500(): void
    {
        $this->authenticate();
        Storage::fake('public');
        Storage::disk('public')->put('products/old.jpg', 'ancienne photo');

        $product = Product::factory()->create([
            'name' => 'Avant',
            'image_path' => 'products/old.jpg',
        ]);

        $realDisk = Storage::disk('public');
        $brokenDisk = Mockery::mock($realDisk)->makePartial();
        $brokenDisk->shouldReceive('delete')->with('products/old.jpg')->andThrow(new RuntimeException('Suppression indisponible'));
        Storage::shouldReceive('disk')->with('public')->andReturn($brokenDisk);

        $response = $this->put("/api/products/{$product->id}", [
            'name' => 'Après',
            'image' => UploadedFile::fake()->image('new.jpg'),
        ]);

        $response->assertOk()
            ->assertJsonPath('data.name', 'Après');

        $fresh = $product->fresh();

        $this->assertSame('Après', $fresh->name);
        $this->assertNotSame('products/old.jpg', $fresh->image_path);
        $realDisk->assertExists('products/old.jpg');
        $realDisk->assertExists($fresh->image_path);
    }

    public function test_failed_normalization_keeps_the_previous_photo(): void
    {
        $this->authenticate();
        Storage::fake('public');
        Storage::disk('public')->put('products/old.jpg', 'ancienne photo');

        $product = Product::factory()->create([
            'name' => 'Avant',
            'image_path' => 'products/old.jpg',
        ]);

        $this->mock(ProductImageService::class)
            ->shouldReceive('normalize')
            ->once()
            ->andThrow(new InvalidProductImageException('La photo n’a pas pu être normalisée.'));

        $response = $this->put("/api/products/{$product->id}", [
            'name' => 'Après',
            'image' => UploadedFile::fake()->image('new.jpg'),
        ]);

        $response->assertUnprocessable()->assertJsonValidationErrors('image');

        $this->assertSame('products/old.jpg', $product->fresh()->image_path);
        $this->assertSame('Avant', $product->fresh()->name);
        Storage::disk('public')->assertExists('products/old.jpg');
        Storage::disk('public')->assertCount('products', 1);
    }

    public function test_creates_an_inactive_product_with_boolean_zero(): void
    {
        $this->authenticate();

        $response = $this->post('/api/products', array_merge($this->productPayload(), [
            'is_active' => '0',
        ]));

        $response->assertCreated()
            ->assertJsonPath('data.is_active', false);

        $this->assertFalse(Product::query()->findOrFail($response->json('data.id'))->is_active);
    }

    public function test_updates_an_active_product_with_a_photo_and_boolean_one(): void
    {
        $this->authenticate();
        Storage::fake('public');

        $product = Product::factory()->create([
            'name' => 'Fil de fer',
            'is_active' => true,
        ]);

        $response = $this->put("/api/products/{$product->id}", [
            'name' => 'Fil de fer galvanisé',
            'is_active' => '1',
            'image' => UploadedFile::fake()->image('active.jpg'),
        ]);

        $response->assertOk();

        $fresh = $product->fresh();

        $this->assertTrue($fresh->is_active);
        $this->assertSame('Fil de fer galvanisé', $fresh->name);
        $this->assertStringStartsWith('products/', $fresh->image_path);
        Storage::disk('public')->assertExists($fresh->image_path);
    }

    public function test_updates_an_inactive_product_with_a_photo_and_boolean_zero(): void
    {
        $this->authenticate();
        Storage::fake('public');

        $product = Product::factory()->create([
            'name' => 'Fil de fer',
            'is_active' => false,
        ]);

        $response = $this->put("/api/products/{$product->id}", [
            'name' => 'Fil de fer recuit',
            'is_active' => '0',
            'image' => UploadedFile::fake()->image('inactive.jpg'),
        ]);

        $response->assertOk();

        $fresh = $product->fresh();

        $this->assertFalse($fresh->is_active);
        $this->assertSame('Fil de fer recuit', $fresh->name);
        $this->assertStringStartsWith('products/', $fresh->image_path);
        Storage::disk('public')->assertExists($fresh->image_path);
    }

    public function test_generates_a_relative_image_url_for_an_existing_photo(): void
    {
        $this->authenticate();

        $product = Product::factory()->create(['image_path' => 'products/photo.jpg']);

        $this->getJson('/api/products')
            ->assertOk()
            ->assertJsonPath('data.0.image_url', '/storage/products/photo.jpg');
    }

    #[TestWith([6, 79, 0])]
    #[TestWith([8, 0, 119])]
    public function test_normalizes_exif_orientation_and_removes_metadata(
        int $orientation,
        int $redX,
        int $redY,
    ): void {
        $this->authenticate();
        Storage::fake('public');

        $response = $this->post('/api/products', array_merge($this->productPayload(), [
            'image' => $this->jpegWithOrientation($orientation),
        ]));

        $response->assertCreated();

        $product = Product::query()->findOrFail($response->json('data.id'));
        $contents = Storage::disk('public')->get($product->image_path);

        $this->assertIsString($contents);
        $this->assertSame([80, 120], $this->dimensionsOf($contents));

        $stored = imagecreatefromstring($contents);
        $this->assertInstanceOf(\GdImage::class, $stored);

        $color = imagecolorat($stored, $redX, $redY);
        $this->assertGreaterThan(200, ($color >> 16) & 0xFF);
        $this->assertLessThan(60, ($color >> 8) & 0xFF);
        imagedestroy($stored);

        $metadata = @exif_read_data(Storage::disk('public')->path($product->image_path));
        $this->assertFalse(is_array($metadata) && isset($metadata['Orientation']));
    }

    #[TestWith([2, 119, 0, 120, 80])]
    #[TestWith([3, 119, 79, 120, 80])]
    #[TestWith([4, 0, 79, 120, 80])]
    #[TestWith([5, 0, 0, 80, 120])]
    #[TestWith([7, 79, 119, 80, 120])]
    public function test_applies_every_exif_flip_and_rotation(
        int $orientation,
        int $redX,
        int $redY,
        int $expectedWidth,
        int $expectedHeight,
    ): void {
        $this->authenticate();
        Storage::fake('public');

        $response = $this->post('/api/products', array_merge($this->productPayload(), [
            'image' => $this->jpegWithOrientation($orientation),
        ]));

        $response->assertCreated();

        $product = Product::query()->findOrFail($response->json('data.id'));
        $contents = Storage::disk('public')->get($product->image_path);

        $this->assertIsString($contents);
        $this->assertSame([$expectedWidth, $expectedHeight], $this->dimensionsOf($contents));

        $stored = imagecreatefromstring($contents);
        $this->assertInstanceOf(\GdImage::class, $stored);

        $color = imagecolorat($stored, $redX, $redY);
        $this->assertGreaterThan(200, ($color >> 16) & 0xFF);
        $this->assertLessThan(60, ($color >> 8) & 0xFF);
        imagedestroy($stored);
    }

    public function test_downscales_a_large_photo_without_changing_its_ratio(): void
    {
        $this->authenticate();
        Storage::fake('public');

        $response = $this->post('/api/products', array_merge($this->productPayload(), [
            'image' => UploadedFile::fake()->image('large.jpg', 2000, 1000),
        ]));

        $response->assertCreated();

        $product = Product::query()->findOrFail($response->json('data.id'));
        $contents = Storage::disk('public')->get($product->image_path);

        $this->assertIsString($contents);
        $this->assertSame([1600, 800], $this->dimensionsOf($contents));
    }

    public function test_does_not_upscale_a_small_photo(): void
    {
        $this->authenticate();
        Storage::fake('public');

        $response = $this->post('/api/products', array_merge($this->productPayload(), [
            'image' => UploadedFile::fake()->image('tiny.png', 24, 16),
        ]));

        $response->assertCreated();

        $product = Product::query()->findOrFail($response->json('data.id'));
        $contents = Storage::disk('public')->get($product->image_path);

        $this->assertIsString($contents);
        $this->assertSame([24, 16], $this->dimensionsOf($contents));
    }

    public function test_preserves_png_transparency(): void
    {
        $this->authenticate();
        Storage::fake('public');

        $response = $this->post('/api/products', array_merge($this->productPayload(), [
            'image' => $this->transparentPng(),
        ]));

        $response->assertCreated();

        $product = Product::query()->findOrFail($response->json('data.id'));
        $contents = Storage::disk('public')->get($product->image_path);

        $this->assertIsString($contents);
        $stored = imagecreatefromstring($contents);
        $this->assertInstanceOf(\GdImage::class, $stored);

        $this->assertSame(127, (imagecolorat($stored, 20, 20) >> 24) & 0x7F);
        $this->assertSame(0, (imagecolorat($stored, 5, 5) >> 24) & 0x7F);
        imagedestroy($stored);
    }

    public function test_rejects_a_corrupted_photo_with_422(): void
    {
        $this->authenticate();
        Storage::fake('public');

        $response = $this->post('/api/products', array_merge($this->productPayload(), [
            'image' => UploadedFile::fake()->createWithContent('broken.jpg', 'pas une image'),
        ]));

        $response->assertUnprocessable()->assertJsonValidationErrors('image');

        $this->assertDatabaseCount('products', 0);
        Storage::disk('public')->assertDirectoryEmpty('products');
    }

    public function test_rejects_an_unsupported_photo_format_with_422(): void
    {
        $this->authenticate();
        Storage::fake('public');

        $response = $this->post('/api/products', array_merge($this->productPayload(), [
            'image' => UploadedFile::fake()->image('photo.gif'),
        ]));

        $response->assertUnprocessable()->assertJsonValidationErrors('image');

        $this->assertDatabaseCount('products', 0);
        Storage::disk('public')->assertDirectoryEmpty('products');
    }

    public function test_rejects_a_photo_with_excessive_dimensions_with_422(): void
    {
        $this->authenticate();
        Storage::fake('public');

        $response = $this->post('/api/products', array_merge($this->productPayload(), [
            'image' => UploadedFile::fake()->image('wide.png', 6100, 1),
        ]));

        $response->assertUnprocessable()
            ->assertJsonValidationErrors('image')
            ->assertJsonPath('errors.image.0', 'Les dimensions de la photo sont trop importantes.');

        $this->assertDatabaseCount('products', 0);
        Storage::disk('public')->assertDirectoryEmpty('products');
    }

    public function test_rejects_a_photo_when_normalization_fails_with_422(): void
    {
        $this->authenticate();
        Storage::fake('public');

        $this->mock(ProductImageService::class)
            ->shouldReceive('normalize')
            ->once()
            ->andThrow(new InvalidProductImageException('La photo n’a pas pu être normalisée.'));

        $response = $this->post('/api/products', array_merge($this->productPayload(), [
            'image' => UploadedFile::fake()->image('photo.jpg'),
        ]));

        $response->assertUnprocessable()
            ->assertJsonValidationErrors('image')
            ->assertJsonPath('errors.image.0', 'La photo n’a pas pu être normalisée.');

        $this->assertDatabaseCount('products', 0);
        Storage::disk('public')->assertDirectoryEmpty('products');
    }

    public function test_deleting_a_product_deletes_only_its_own_photo(): void
    {
        $this->authenticate();
        Storage::fake('public');

        Storage::disk('public')->put('products/own.jpg', 'photo du produit supprime');
        Storage::disk('public')->put('products/other.jpg', 'photo conservee');

        $deleted = Product::factory()->create(['image_path' => 'products/own.jpg']);
        $kept = Product::factory()->create(['image_path' => 'products/other.jpg']);

        $this->deleteJson("/api/products/{$deleted->id}")
            ->assertOk()
            ->assertJsonPath('message', 'Produit supprimé.');

        $this->assertDatabaseMissing('products', ['id' => $deleted->id]);
        $this->assertDatabaseHas('products', ['id' => $kept->id]);
        Storage::disk('public')->assertMissing('products/own.jpg');
        Storage::disk('public')->assertExists('products/other.jpg');
    }

    public function test_a_storage_failure_after_deletion_does_not_turn_the_response_into_a_500(): void
    {
        $this->authenticate();
        Storage::fake('public');

        Storage::disk('public')->put('products/photo.jpg', 'ancienne photo');

        $product = Product::factory()->create(['image_path' => 'products/photo.jpg']);

        $realDisk = Storage::disk('public');
        $brokenDisk = Mockery::mock($realDisk)->makePartial();
        $brokenDisk->shouldReceive('delete')->with('products/photo.jpg')->andThrow(new RuntimeException('Suppression indisponible'));
        Storage::shouldReceive('disk')->with('public')->andReturn($brokenDisk);

        $this->deleteJson("/api/products/{$product->id}")
            ->assertOk()
            ->assertJsonPath('message', 'Produit supprimé.');

        $this->assertDatabaseMissing('products', ['id' => $product->id]);
    }

    public function test_a_database_failure_during_deletion_is_not_hidden(): void
    {
        $this->authenticate();
        Storage::fake('public');

        Storage::disk('public')->put('products/photo.jpg', 'photo conservee');

        $product = Product::factory()->create(['image_path' => 'products/photo.jpg']);

        Product::deleting(function (): never {
            throw new RuntimeException('Suppression en base impossible');
        });

        try {
            $this->deleteJson("/api/products/{$product->id}")->assertStatus(500);
        } finally {
            Product::flushEventListeners();
        }

        $this->assertDatabaseHas('products', ['id' => $product->id]);
        Storage::disk('public')->assertExists('products/photo.jpg');
    }
}
