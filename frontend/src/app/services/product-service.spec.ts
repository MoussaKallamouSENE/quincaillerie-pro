import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../environments/environment';
import type { Product, ProductDraft, ProductsPage } from './product.model';
import { ProductService } from './product-service';

const EMPTY_PAGE: ProductsPage = {
  data: [],
  meta: {
    current_page: 1,
    from: null,
    last_page: 1,
    per_page: 15,
    to: null,
    total: 0,
  },
};

const PRODUCT: Product = {
  id: 7,
  sku: 'PRD-0006',
  name: 'Marteau 500 g',
  category: { id: 1, name: 'Outillage' },
  unit: { id: 2, name: 'Pièce', symbol: 'pcs' },
  purchase_price: '3500.00',
  sale_price: '5500.00',
  stock_quantity: 120,
  min_stock_alert: 20,
  is_active: true,
  is_low_stock: false,
};

const DRAFT: ProductDraft = {
  name: 'Marteau 500 g',
  sku: 'PRD-0006',
  category_id: 1,
  unit_id: 2,
  purchase_price: 3500,
  sale_price: 5500,
  stock_quantity: 120,
  min_stock_alert: 20,
};

describe('ProductService', () => {
  let service: ProductService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });

    service = TestBed.inject(ProductService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('should GET the products collection', () => {
    let received: ProductsPage | undefined;

    service.getProducts().subscribe((page) => {
      received = page;
    });

    const request = httpMock.expectOne(`${environment.apiUrl}/products`);

    expect(request.request.method).toBe('GET');
    request.flush(EMPTY_PAGE);

    expect(received).toEqual(EMPTY_PAGE);
  });

  it('should forward the filters as query parameters', () => {
    service.getProducts({ search: 'perceuse', low_stock: true, per_page: 50 }).subscribe();

    const request = httpMock.expectOne(
      (candidate) => candidate.url === `${environment.apiUrl}/products`,
    );

    expect(request.request.params.get('search')).toBe('perceuse');
    expect(request.request.params.get('low_stock')).toBe('1');
    expect(request.request.params.get('per_page')).toBe('50');

    request.flush(EMPTY_PAGE);
  });

  it('should expose a request descriptor for httpResource', () => {
    const descriptor = service.listRequest({ per_page: 100 });

    expect(descriptor.url).toBe(`${environment.apiUrl}/products`);
    expect((descriptor.params as Record<string, unknown>)['per_page']).toBe(100);
  });

  it('should POST the new product to the products collection', () => {
    let created: Product | undefined;

    service.createProduct(DRAFT).subscribe((product) => {
      created = product;
    });

    const request = httpMock.expectOne(`${environment.apiUrl}/products`);

    expect(request.request.method).toBe('POST');
    expect(request.request.body instanceof FormData).toBe(true);
    expect((request.request.body as FormData).get('is_active')).toBe('1');

    // Laravel enveloppe le produit cree dans une cle `data`.
    request.flush({ data: PRODUCT });

    expect(created).toEqual(PRODUCT);
  });

  it('should serialize an inactive creation as zero', () => {
    service.createProduct({ ...DRAFT, is_active: false }).subscribe();

    const request = httpMock.expectOne(`${environment.apiUrl}/products`);
    const body = request.request.body as FormData;

    expect(body.get('is_active')).toBe('0');
    request.flush({ data: { ...PRODUCT, is_active: false } });
  });

  it('should PUT the edited product to its resource URL', () => {
    let updated: Product | undefined;

    service
      .updateProduct(7, { ...DRAFT, is_active: false, remove_image: true })
      .subscribe((product) => {
        updated = product;
      });

    const request = httpMock.expectOne(`${environment.apiUrl}/products/7`);

    expect(request.request.method).toBe('PUT');
    expect(request.request.body instanceof FormData).toBe(true);
    expect((request.request.body as FormData).get('is_active')).toBe('0');
    expect((request.request.body as FormData).get('remove_image')).toBe('1');

    request.flush({ data: { ...PRODUCT, is_active: false } });

    expect(updated?.is_active).toBe(false);
  });

  it('should serialize an active modification as one', () => {
    service.updateProduct(7, { ...DRAFT, is_active: true }).subscribe();

    const request = httpMock.expectOne(`${environment.apiUrl}/products/7`);

    expect((request.request.body as FormData).get('is_active')).toBe('1');
    request.flush({ data: PRODUCT });
  });

  it('should GET a single product from its resource URL', () => {
    let product: Product | undefined;

    service.getProduct(7).subscribe((response) => {
      product = response;
    });

    const request = httpMock.expectOne(`${environment.apiUrl}/products/7`);

    expect(request.request.method).toBe('GET');
    request.flush({ data: PRODUCT });

    expect(product?.id).toBe(7);
  });

  it('should send only is_active when partially updating a product', () => {
    service.updateProduct(7, { is_active: false }).subscribe();

    const request = httpMock.expectOne(`${environment.apiUrl}/products/7`);
    const body = request.request.body as FormData;

    expect(request.request.method).toBe('PUT');
    expect(Array.from(body.keys())).toEqual(['is_active']);
    expect(body.get('is_active')).toBe('0');
    request.flush({ data: { ...PRODUCT, is_active: false } });
  });

  it('should DELETE the product by id', () => {
    let message: string | undefined;

    service.deleteProduct(7).subscribe((response) => {
      message = response.message;
    });

    const request = httpMock.expectOne(`${environment.apiUrl}/products/7`);

    expect(request.request.method).toBe('DELETE');
    request.flush({ message: 'Produit supprimé.' });

    expect(message).toBe('Produit supprimé.');
  });
});
