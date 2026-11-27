import { registerLocaleData } from '@angular/common';
import { provideHttpClient, HttpRequest } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { LOCALE_ID, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import localeFr from '@angular/common/locales/fr';
import { AuthService } from '../../core/auth/auth-service';
import { ToastService } from '../../core/toast/toast-service';
import type { Product, ProductsPage } from '../../services/product.model';
import { ProductList } from './product-list';

// L'application s'execute en francais (`app.config.ts`) : les specs doivent
// reproduire cette locale pour que les montants soient formates pareil.
registerLocaleData(localeFr);

function buildProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 1,
    sku: 'PRD-0001',
    name: 'Perceuse à percussion 800W',
    category: { id: 1, name: 'Outillage' },
    unit: { id: 1, name: 'Pièce', symbol: 'pce' },
    purchase_price: '45000.00',
    sale_price: '67500.00',
    stock_quantity: 40,
    min_stock_alert: 10,
    is_active: true,
    is_low_stock: false,
    ...overrides,
  };
}

/**
 * Remplace les espaces typographiques par une espace normale.
 *
 * En locale francaise, le separateur de milliers est une espace fine
 * insecable (U+202F) : sans cette normalisation, les montants formates ne
 * sont pas comparables a une chaine ecrite a la main.
 */
function normalizeSpaces(text: string): string {
  return text.replace(/[  ]/g, ' ');
}

function buildPage(data: Product[]): ProductsPage {
  return buildPageWithMeta(data, 1, 1, data.length);
}

function buildPageWithMeta(
  data: Product[],
  currentPage: number,
  lastPage: number,
  total: number,
): ProductsPage {
  return {
    data,
    meta: {
      current_page: currentPage,
      from: data.length ? (currentPage - 1) * 20 + 1 : null,
      last_page: lastPage,
      per_page: 20,
      to: data.length ? (currentPage - 1) * 20 + data.length : null,
      total,
    },
  };
}

/** Categories de reference, renvoyees par `GET /api/categories`. */
const CATEGORIES = {
  data: [
    { id: 1, name: 'Outillage', description: null, is_active: true },
    { id: 2, name: 'Peinture', description: null, is_active: true },
  ],
};

/** Unites de reference, renvoyees par `GET /api/units`. */
const UNITS = {
  data: [
    { id: 1, name: 'Pièce', symbol: 'pcs', description: null, is_active: true },
    { id: 2, name: 'Kilogramme', symbol: 'kg', description: null, is_active: true },
  ],
};

describe('ProductList', () => {
  let fixture: ComponentFixture<ProductList>;
  let httpMock: HttpTestingController;
  let toastService: ToastService;

  /** Roles du faux utilisateur connecte. */
  const roles = signal<string[]>(['Admin']);

  const authMock = {
    hasRole: (...allowed: string[]) => allowed.some((role) => roles().includes(role)),
  };

  /** Requete du catalogue produits. */
  const isCatalogRequest = (request: HttpRequest<unknown>) => request.url.endsWith('/api/products');

  /** Requete de la liste des categories. */
  const isCategoriesRequest = (request: HttpRequest<unknown>) =>
    request.url.endsWith('/api/categories');

  /** Requete de la liste des unites. */
  const isUnitsRequest = (request: HttpRequest<unknown>) => request.url.endsWith('/api/units');

  let catalogueProducts: Product[] = [];

  /** Repond au catalogue et stabilise la vue. */
  async function flushProducts(products: Product[]): Promise<void> {
    catalogueProducts = products;
    httpMock.expectOne(isCatalogRequest).flush(buildPage(products));

    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function flushPage(page: ProductsPage): Promise<void> {
    catalogueProducts = page.data;
    httpMock.expectOne(isCatalogRequest).flush(page);
    await settle();
  }

  /** Recharge le catalogue avec une nouvelle liste. */
  async function reloadProducts(products: Product[]): Promise<void> {
    catalogueProducts = products;
    (fixture.componentInstance as unknown as { products: { reload: () => void } }).products.reload();

    await settle();
    httpMock.expectOne(isCatalogRequest).flush(buildPage(products));

    await settle();
  }

  /** Repond aux listes de reference et stabilise la vue. */
  async function flushReferences(): Promise<void> {
    httpMock.expectOne(isCategoriesRequest).flush(CATEGORIES);
    httpMock.expectOne(isUnitsRequest).flush(UNITS);

    await fixture.whenStable();
    fixture.detectChanges();
  }

  /**
   * Laisse les reponses HTTP et les signaux se propager.
   *
   * `fixture.whenStable()` ne peut pas etre utilise ici : le rechargement du
   * catalogue laisse une requete en attente, qui bloquerait l'attente.
   */
  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }

  /** Saisit un terme dans la barre de recherche et repond a la requette debouchee. */
  async function search(term: string): Promise<void> {
    const input = (fixture.nativeElement as HTMLElement).querySelector(
      'input[type="search"]',
    ) as HTMLInputElement;

    input.value = term;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    await new Promise((resolve) => setTimeout(resolve, 200));
    await settle();

    const normalizedTerm = normalize(term);
    const matches = catalogueProducts.filter(
      (product) =>
        normalize(product.name).includes(normalizedTerm) ||
        normalize(product.sku).includes(normalizedTerm),
    );

    const request = httpMock.expectOne(isCatalogRequest);
    expect(request.request.params.get('search')).toBe(term);
    expect(request.request.params.get('page')).toBe('1');
    request.flush(buildPage(matches));
    await settle();
  }

  function changeFilter(selector: string, value: string): void {
    const select = (fixture.nativeElement as HTMLElement).querySelector(
      selector,
    ) as HTMLSelectElement;

    select.value = value;
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  function changeLowStockFilter(): void {
    const checkbox = (fixture.nativeElement as HTMLElement).querySelector(
      'input[aria-label="Afficher uniquement les stocks faibles"]',
    ) as HTMLInputElement;

    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  function normalize(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  /** Lignes du tableau des produits. */
  function rows(): HTMLTableRowElement[] {
    return Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr'),
    ) as HTMLTableRowElement[];
  }

  /** Requete sur la ressource d'un produit (modification ou suppression). */
  const isProductResourceRequest = (request: HttpRequest<unknown>) =>
    /\/api\/products\/\d+$/.test(request.url);

  /** Modale de creation ou de modification, si elle est ouverte. */
  function dialog(): HTMLElement | null {
    return (fixture.nativeElement as HTMLElement).querySelector('[role="dialog"]');
  }

  /** Confirmation de suppression, si elle est ouverte. */
  function confirmation(): HTMLElement | null {
    return (fixture.nativeElement as HTMLElement).querySelector(
      '[aria-labelledby="delete-product-title"]',
    );
  }

  /** Bouton d'action identifie par son libelle accessible. */
  function buttonByLabel(label: string): HTMLButtonElement | null {
    return (
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
      ).find((button) => button.getAttribute('aria-label') === label) ?? null
    );
  }

  /** Bouton d'une modale identifie par son texte. */
  function buttonByText(label: string, scope: HTMLElement): HTMLButtonElement | null {
    return (
      Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.textContent?.trim() === label,
      ) ?? null
    );
  }

  /** Proposition de désactivation, si elle est ouverte. */
  function deactivation(): HTMLElement | null {
    return (fixture.nativeElement as HTMLElement).querySelector(
      '[aria-labelledby="deactivation-title"]',
    );
  }

  /** Déclenche le refus lié à l'historique puis ouvre la proposition de désactivation. */
  async function offerDeactivation(): Promise<void> {
    await flushProducts([buildProduct()]);

    buttonByLabel('Supprimer Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    buttonByText('Supprimer', confirmation() as HTMLElement)?.click();
    fixture.detectChanges();

    httpMock.expectOne(isProductResourceRequest).flush(
      {
        message:
          'Ce produit possède un historique (ventes, achats ou mouvements). Désactivez-le plutôt que de le supprimer.',
        code: 'product_has_history',
      },
      { status: 409, statusText: 'Conflict' },
    );

    await settle();
  }

  /** Ouvre la modale de creation. */
  function openModal(): void {
    const button = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ).find((candidate) => candidate.textContent?.trim().startsWith('Nouveau Produit'));

    button?.click();
    fixture.detectChanges();
  }

  /** Saisit une valeur dans un champ du formulaire. */
  function setField(selector: string, value: string): void {
    const input = (fixture.nativeElement as HTMLElement).querySelector(
      selector,
    ) as HTMLInputElement;

    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function setFormControl(name: string, value: unknown): void {
    const form = (
      fixture.componentInstance as unknown as {
        form: { controls: Record<string, { setValue: (next: unknown) => void }> };
      }
    ).form;

    form.controls[name].setValue(value);
    fixture.detectChanges();
  }

  /** Choisit une option dans une liste deroulante. */
  function selectField(selector: string, label: string): void {
    const select = (fixture.nativeElement as HTMLElement).querySelector(
      selector,
    ) as HTMLSelectElement;
    const option = Array.from(select.options).find((candidate) =>
      candidate.textContent?.trim().includes(label),
    );

    select.value = option?.value ?? '';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  /** Remplit le formulaire avec un produit valide. */
  function fillForm(): void {
    setField('#product-name', 'Marteau 500 g');
    setField('#product-sku', 'PRD-0006');
    selectField('#product-category', 'Outillage');
    selectField('#product-unit', 'Pièce');
    setField('#product-purchase-price', '3500');
    setField('#product-sale-price', '5500');
    setField('#product-stock', '120');
    setField('#product-alert', '20');
  }

  /** Soumet le formulaire de creation. */
  function submitForm(): void {
    const form = (fixture.nativeElement as HTMLElement).querySelector('form') as HTMLFormElement;

    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    roles.set(['Admin']);

    await TestBed.configureTestingModule({
      imports: [ProductList],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: LOCALE_ID, useValue: 'fr-FR' },
        { provide: AuthService, useValue: authMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProductList);
    httpMock = TestBed.inject(HttpTestingController);
    toastService = TestBed.inject(ToastService);

    // Rendu initial et execution des effets : la requete du catalogue est
    // emise par la ressource de la page.
    fixture.detectChanges();
    httpMock.expectOne(isCategoriesRequest).flush(CATEGORIES);
    httpMock.expectOne(isUnitsRequest).flush(UNITS);
    await settle();
  });

  afterEach(() => {
    for (const request of httpMock.match(isCategoriesRequest)) {
      request.flush({ data: [] });
    }

    for (const request of httpMock.match(isUnitsRequest)) {
      request.flush({ data: [] });
    }

    for (const request of httpMock.match(isCatalogRequest)) {
      request.flush(request.request.method === 'POST' ? { data: buildProduct() } : buildPage([]));
    }
  });

  it('should create', () => {
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('should announce the loading of the catalogue', () => {
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Chargement du catalogue');
  });

  it('should reject a zero sale price before sending the product', async () => {
    await flushProducts([buildProduct()]);
    openModal();
    fillForm();
    setField('#product-sale-price', '0');
    submitForm();

    expect(
      httpMock.match(
        (request) => request.method === 'POST' && request.url.endsWith('/api/products'),
      ),
    ).toHaveLength(0);
    expect(dialog()?.textContent).toContain('La valeur doit être supérieure à zéro.');
  });

  it('should reject a decimal sale price before sending the product', async () => {
    await flushProducts([buildProduct()]);
    openModal();
    fillForm();
    setField('#product-sale-price', '1250.50');
    submitForm();

    expect(
      httpMock.match(
        (request) => request.method === 'POST' && request.url.endsWith('/api/products'),
      ),
    ).toHaveLength(0);
    expect(dialog()?.textContent).toContain(
      'Le prix de vente doit être un nombre entier de FCFA.',
    );
  });

  it('should send another integer sale price when creating a product', async () => {
    await flushProducts([buildProduct()]);
    openModal();
    fillForm();
    setField('#product-sale-price', '1251');
    submitForm();

    const request = httpMock.expectOne(isCatalogRequest);
    const body = request.request.body as FormData;

    expect(request.request.method).toBe('POST');
    expect(body.get('sale_price')).toBe('1251');

    request.flush({ data: buildProduct({ sale_price: '1251.00' }) });
    await settle();
  });

  it('should reject a plus-signed sale price before sending the product', async () => {
    await flushProducts([buildProduct()]);
    openModal();
    fillForm();
    setFormControl('sale_price', '+1250');
    submitForm();

    expect(httpMock.match(isCatalogRequest)).toHaveLength(0);
    expect(dialog()?.textContent).toContain(
      'Le prix de vente doit être un nombre entier de FCFA.',
    );
  });

  it('should render the products returned by the API', async () => {
    await flushProducts([
      buildProduct(),
      buildProduct({
        id: 2,
        sku: 'PRD-0004',
        name: 'Écharpe de câbles 5 m',
        category: { id: 2, name: 'Électricité' },
        purchase_price: '3500.00',
        sale_price: '5500.00',
        stock_quantity: 12,
      }),
    ]);

    const element = fixture.nativeElement as HTMLElement;
    const text = normalizeSpaces(element.textContent ?? '');

    expect(rows()).toHaveLength(2);
    expect(text).toContain('PRD-0001');
    expect(text).toContain('Perceuse à percussion 800W');
    expect(text).toContain('Outillage');
    expect(text).toContain('Électricité');
    expect(text).toContain(' 45 000');
    expect(text).toContain(' 67 500');
    expect(text).toContain('40');
  });

  it('should show a placeholder for a decimal sale price coming from the API', async () => {
    await flushProducts([
      buildProduct({ id: 2, sku: 'PRD-0009', sale_price: '1250.50' }),
    ]);

    const text = normalizeSpaces(rows()[0]?.textContent ?? '');

    expect(text).toContain('PRD-0009');
    expect(text).toContain('—');
    expect(text).not.toContain(' 1 251');
  });

  it('should hide the purchase price from an employee', async () => {
    roles.set(['Employé']);
    fixture.detectChanges();

    await flushProducts([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;
    const text = normalizeSpaces(element.textContent ?? '');
    const headers = Array.from(element.querySelectorAll('thead th')).map((header) =>
      header.textContent?.trim(),
    );

    expect(headers).not.toContain("Prix d'achat");
    expect(text).not.toContain(' 45 000');
    expect(text).toContain(' 67 500');
  });

  it('should display the stock in red when it reaches the alert threshold', async () => {
    await flushProducts([
      buildProduct({ id: 1, sku: 'PRD-0001', stock_quantity: 4, is_low_stock: true }),
      buildProduct({ id: 2, sku: 'PRD-0002', stock_quantity: 40, is_low_stock: false }),
    ]);

    const [lowStockRow, healthyRow] = rows();

    expect(lowStockRow.querySelector('.text-red-400')?.textContent).toContain('4');
    expect(healthyRow.querySelector('.text-red-400')).toBeNull();
  });

  it('should filter the products by name', async () => {
    await flushProducts([
      buildProduct({ id: 1, sku: 'PRD-0001', name: 'Perceuse à percussion 800W' }),
      buildProduct({ id: 2, sku: 'PRD-0004', name: 'Écharpe de câbles 5 m' }),
    ]);

    await search('perceuse');

    expect(rows()).toHaveLength(1);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('PRD-0001');
  });

  it('should ignore the accents when filtering', async () => {
    await flushProducts([
      buildProduct({ id: 1, sku: 'PRD-0001', name: 'Perceuse à percussion 800W' }),
      buildProduct({ id: 2, sku: 'PRD-0004', name: 'Écharpe de câbles 5 m' }),
    ]);

    await search('echarpe');

    expect(rows()).toHaveLength(1);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('PRD-0004');
  });

  it('should show an empty state when the search matches nothing', async () => {
    await flushProducts([buildProduct()]);

    await search('marteau');

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Aucun produit ne correspond');
  });

  it('should filter the products by SKU on the server', async () => {
    await flushProducts([
      buildProduct({ id: 1, sku: 'PRD-0001', name: 'Perceuse à percussion 800W' }),
      buildProduct({ id: 2, sku: 'PRD-0002', name: 'Tournevis crocodile' }),
    ]);

    await search('PRD-0002');

    expect(rows()).toHaveLength(1);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Tournevis crocodile');
  });

  it('should send the category filter to the server', async () => {
    const paint = buildProduct({
      id: 2,
      sku: 'PRD-0002',
      name: 'Peinture glycérophtalique',
      category: { id: 2, name: 'Peinture' },
    });

    await flushProducts([buildProduct(), paint]);
    changeFilter('select[aria-label="Filtrer par catégorie"]', '2');
    await settle();

    const request = httpMock.expectOne(isCatalogRequest);
    expect(request.request.params.get('category_id')).toBe('2');
    expect(request.request.params.get('page')).toBe('1');
    expect(request.request.params.get('per_page')).toBe('20');
    expect(request.request.params.has('search')).toBe(false);
    request.flush(buildPage([paint]));
    await settle();

    expect(rows()).toHaveLength(1);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('PRD-0002');
  });

  it('should send the unit filter to the server', async () => {
    const kilo = buildProduct({
      id: 3,
      sku: 'PRD-0003',
      name: 'Ciment sac 25 kg',
      unit: { id: 2, name: 'Kilogramme', symbol: 'kg' },
    });

    await flushProducts([buildProduct(), kilo]);
    changeFilter('select[aria-label="Filtrer par unité"]', '2');
    await settle();

    const request = httpMock.expectOne(isCatalogRequest);
    expect(request.request.params.get('unit_id')).toBe('2');
    expect(request.request.params.get('page')).toBe('1');
    request.flush(buildPage([kilo]));
    await settle();

    expect(rows()).toHaveLength(1);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('PRD-0003');
  });

  it('should send the low-stock filter to the server', async () => {
    const lowStock = buildProduct({
      id: 4,
      sku: 'PRD-0004',
      name: 'Clou 20 mm',
      stock_quantity: 4,
      is_low_stock: true,
    });

    await flushProducts([buildProduct(), lowStock]);
    changeLowStockFilter();
    await settle();

    const request = httpMock.expectOne(isCatalogRequest);
    expect(request.request.params.get('low_stock')).toBe('1');
    expect(request.request.params.get('page')).toBe('1');
    request.flush(buildPage([lowStock]));
    await settle();

    expect(rows()).toHaveLength(1);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('PRD-0004');
  });

  it('should combine search, category and low-stock filters on the server', async () => {
    await flushProducts([buildProduct()]);
    await search('marteau');

    changeFilter('select[aria-label="Filtrer par catégorie"]', '2');
    await settle();
    httpMock.expectOne(isCatalogRequest).flush(buildPage([]));
    await settle();

    changeLowStockFilter();
    await settle();

    const request = httpMock.expectOne(isCatalogRequest);
    expect(request.request.params.get('search')).toBe('marteau');
    expect(request.request.params.get('category_id')).toBe('2');
    expect(request.request.params.get('low_stock')).toBe('1');
    expect(request.request.params.get('page')).toBe('1');
    request.flush(buildPage([]));
    await settle();

    expect(rows()).toHaveLength(0);
  });

  it('should preserve filters while navigating between catalogue pages', async () => {
    const page = buildPageWithMeta([buildProduct()], 1, 2, 21);

    await flushPage(page);
    changeFilter('select[aria-label="Filtrer par catégorie"]', '2');
    await settle();
    httpMock.expectOne(isCatalogRequest).flush(page);
    await settle();

    const element = fixture.nativeElement as HTMLElement;
    buttonByText('2', element)?.click();
    fixture.detectChanges();
    await settle();

    const request = httpMock.expectOne(isCatalogRequest);
    expect(request.request.params.get('category_id')).toBe('2');
    expect(request.request.params.get('page')).toBe('2');
    request.flush(
      buildPageWithMeta(
        [buildProduct({ id: 21, sku: 'PRD-0021', name: 'Coffret outils' })],
        2,
        2,
        21,
      ),
    );
    await settle();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('PRD-0021');
  });

  it('should reset every filter and return to the first page', async () => {
    const paint = buildProduct({
      id: 2,
      sku: 'PRD-0002',
      name: 'Peinture glycérophtalique',
      category: { id: 2, name: 'Peinture' },
    });
    const element = fixture.nativeElement as HTMLElement;

    await flushProducts([buildProduct(), paint]);
    changeFilter('select[aria-label="Filtrer par catégorie"]', '2');
    await settle();
    httpMock.expectOne(isCatalogRequest).flush(buildPage([paint]));
    await settle();

    buttonByText('Réinitialiser les filtres', element)?.click();
    fixture.detectChanges();
    await settle();

    const request = httpMock.expectOne(isCatalogRequest);
    expect(request.request.params.has('category_id')).toBe(false);
    expect(request.request.params.has('unit_id')).toBe(false);
    expect(request.request.params.has('low_stock')).toBe(false);
    expect(request.request.params.get('page')).toBe('1');
    request.flush(buildPage([buildProduct(), paint]));
    await settle();

    expect(rows()).toHaveLength(2);
  });

  it('should show a filter-specific empty state', async () => {
    await flushProducts([buildProduct()]);
    changeFilter('select[aria-label="Filtrer par catégorie"]', '2');
    await settle();
    httpMock.expectOne(isCatalogRequest).flush(buildPage([]));
    await settle();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Aucun produit ne correspond aux filtres sélectionnés',
    );
  });

  it('should show the API error when a filtered search fails', async () => {
    await flushProducts([buildProduct()]);
    changeFilter('select[aria-label="Filtrer par catégorie"]', '2');
    await settle();

    httpMock.expectOne(isCatalogRequest).flush(
      { message: 'Erreur interne du serveur.' },
      { status: 500, statusText: 'Server Error' },
    );
    await settle();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Catalogue indisponible');
    expect(element.textContent).toContain('Erreur interne du serveur.');
  });

  it('should show an error state and allow retrying', async () => {
    httpMock
      .expectOne(isCatalogRequest)
      .flush(
        { message: 'Erreur interne du serveur.' },
        { status: 500, statusText: 'Server Error' },
      );

    await fixture.whenStable();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Catalogue indisponible');
    expect(element.textContent).toContain('Erreur interne du serveur.');

    const retry = Array.from(element.querySelectorAll('button')).find((button) =>
      button.textContent?.trim().startsWith('Réessayer'),
    );

    expect(retry).toBeTruthy();
    retry?.click();
    fixture.detectChanges();

    httpMock.expectOne(isCatalogRequest).flush(buildPage([buildProduct()]));

    await fixture.whenStable();
    fixture.detectChanges();

    expect(element.textContent).toContain('Perceuse à percussion 800W');
  });

  it('should display a button to create a product', () => {
    const element = fixture.nativeElement as HTMLElement;
    const button = Array.from(element.querySelectorAll('button')).find((candidate) =>
      candidate.textContent?.trim().startsWith('Nouveau Produit'),
    );

    expect(button).toBeTruthy();
  });

  it('should open the creation modal and load the reference lists', async () => {
    await flushProducts([buildProduct()]);

    expect(dialog()).toBeNull();

    openModal();

    expect(dialog()).toBeTruthy();

    const element = fixture.nativeElement as HTMLElement;
    const options = Array.from(element.querySelectorAll('#product-category option')).map((option) =>
      option.textContent?.trim(),
    );

    expect(options).toContain('Outillage');
    expect(options).toContain('Peinture');
  });

  it('should close the modal with the cancel button', async () => {
    await flushProducts([buildProduct()]);
    openModal();
    const cancel = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ).find((candidate) => candidate.textContent?.trim() === 'Annuler');

    cancel?.click();
    fixture.detectChanges();

    expect(dialog()).toBeNull();
  });

  it('should focus the name field when the modal opens', async () => {
    await flushProducts([buildProduct()]);
    openModal();
    const name = (fixture.nativeElement as HTMLElement).querySelector(
      '#product-name',
    ) as HTMLInputElement;

    expect(document.activeElement).toBe(name);
  });

  it('should not send anything when the form is incomplete', async () => {
    await flushProducts([buildProduct()]);
    openModal();
    setField('#product-name', 'Marteau 500 g');
    submitForm();

    expect(httpMock.match(isCatalogRequest)).toHaveLength(0);

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Ce champ est obligatoire.');
    expect(dialog()).toBeTruthy();
  });

  it('should create the product, close the modal and refresh the catalogue', async () => {
    await flushProducts([buildProduct()]);
    openModal();
    fillForm();
    submitForm();

    const request = httpMock.expectOne(isCatalogRequest);

    expect(request.request.method).toBe('POST');
    expect(request.request.body instanceof FormData).toBe(true);

    request.flush({ data: buildProduct({ id: 9, name: 'Marteau 500 g', sku: 'PRD-0006' }) });

    await settle();

    // La modale est fermee et un toast de succes est publie.
    expect(dialog()).toBeNull();
    expect(toastService.toasts()).toHaveLength(1);
    expect(toastService.toasts()[0].type).toBe('success');
    expect(toastService.toasts()[0].message).toContain('Marteau 500 g');

    // Le catalogue est recharge.
    httpMock
      .expectOne(isCatalogRequest)
      .flush(buildPage([buildProduct(), buildProduct({ id: 9, name: 'Marteau 500 g' })]));

    await settle();

    expect(rows()).toHaveLength(2);
  });

  it('should display the server error when the creation fails', async () => {
    await flushProducts([buildProduct()]);
    openModal();
    fillForm();
    submitForm();

    httpMock
      .expectOne(isCatalogRequest)
      .flush(
        { message: 'Erreur interne du serveur.' },
        { status: 500, statusText: 'Server Error' },
      );

    await settle();

    const element = fixture.nativeElement as HTMLElement;

    // La modale reste ouverte pour permettre de corriger la saisie.
    expect(dialog()).toBeTruthy();
    expect(element.textContent).toContain('Erreur interne du serveur.');
    expect(toastService.toasts()).toHaveLength(0);
  });

  it('should expose modification and deletion actions for each product', async () => {
    await flushProducts([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;
    const headers = Array.from(element.querySelectorAll('thead th')).map((header) =>
      header.textContent?.trim(),
    );

    expect(headers).toContain('Actions');
    expect(buttonByLabel('Modifier Perceuse à percussion 800W')).toBeTruthy();
    expect(buttonByLabel('Supprimer Perceuse à percussion 800W')).toBeTruthy();
    expect(rows()[0].textContent).toContain('Modifier');
    expect(rows()[0].textContent).toContain('Supprimer');
  });

  it('should hide the actions from an employee', async () => {
    roles.set(['Employé']);
    fixture.detectChanges();

    await flushProducts([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;
    const headers = Array.from(element.querySelectorAll('thead th')).map((header) =>
      header.textContent?.trim(),
    );

    expect(headers).not.toContain('Actions');
    expect(buttonByLabel('Modifier Perceuse à percussion 800W')).toBeNull();
    expect(buttonByLabel('Supprimer Perceuse à percussion 800W')).toBeNull();
  });

  it('should open the edit form prefilled with the product data', async () => {
    await flushProducts([
      buildProduct({
        image_url: '/storage/products/photo.jpg',
        is_active: false,
      }),
    ]);

    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const field = (selector: string) => element.querySelector(selector) as HTMLInputElement;

    expect(dialog()?.textContent).toContain('Modifier le produit');
    expect(field('#product-name').value).toBe('Perceuse à percussion 800W');
    expect(field('#product-sku').value).toBe('PRD-0001');
    expect(field('#product-purchase-price').value).toBe('45000');
    expect(field('#product-sale-price').value).toBe('67500');
    expect(field('#product-stock').value).toBe('40');
    expect(field('#product-alert').value).toBe('10');
    expect(field('input[type="checkbox"]').checked).toBe(false);
    expect(element.textContent).toContain('Enregistrer les modifications');
    expect(element.querySelector('img[alt="Aperçu de la photo"]')?.getAttribute('src')).toContain(
      'photo.jpg',
    );
  });

  it('should refuse to save a product whose API sale price is decimal', async () => {
    await flushProducts([buildProduct({ sale_price: '1250.50' })]);

    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    submitForm();

    expect(httpMock.match(isProductResourceRequest)).toHaveLength(0);
    expect(dialog()?.textContent).toContain(
      'Le prix de vente doit être un nombre entier de FCFA.',
    );
  });

  it('should send another integer sale price when editing a product', async () => {
    await flushProducts([buildProduct()]);

    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    setField('#product-sale-price', '1251');
    submitForm();

    const request = httpMock.expectOne(isProductResourceRequest);
    const body = request.request.body as FormData;

    expect(request.request.method).toBe('PUT');
    expect(body.get('sale_price')).toBe('1251');

    request.flush({
      data: buildProduct({ name: 'Perceuse à percussion 800W', sale_price: '1251.00' }),
    });
    await settle();

    httpMock.expectOne(isCatalogRequest).flush(buildPage([buildProduct({ sale_price: '1251.00' })]));
    await settle();
  });

  it('should reject a plus-signed sale price when editing a product', async () => {
    await flushProducts([buildProduct()]);

    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    setFormControl('sale_price', '+1250');
    submitForm();

    expect(httpMock.match(isProductResourceRequest)).toHaveLength(0);
    expect(dialog()?.textContent).toContain(
      'Le prix de vente doit être un nombre entier de FCFA.',
    );
  });

  it('should update the product, close the form and refresh the catalogue', async () => {
    await flushProducts([buildProduct()]);

    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    setField('#product-name', 'Perceuse 1000W');
    setField('#product-sale-price', '70000');
    submitForm();

    const request = httpMock.expectOne(isProductResourceRequest);
    const body = request.request.body as FormData;

    expect(request.request.method).toBe('PUT');
    expect(request.request.body instanceof FormData).toBe(true);
    expect(body.get('name')).toBe('Perceuse 1000W');
    expect(body.get('sale_price')).toBe('70000');

    const save = dialog()?.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(save?.disabled).toBe(true);

    request.flush({
      data: buildProduct({ name: 'Perceuse 1000W', sale_price: '70000.00' }),
    });

    await settle();

    expect(dialog()).toBeNull();
    expect(toastService.toasts()[0].type).toBe('success');
    expect(toastService.toasts()[0].message).toContain('Perceuse 1000W');

    httpMock
      .expectOne(isCatalogRequest)
      .flush(buildPage([buildProduct({ name: 'Perceuse 1000W', sale_price: '70000.00' })]));

    await settle();

    expect(rows()[0].textContent).toContain('Perceuse 1000W');
  });

  it('should send an active product with its photo as a Laravel boolean one', async () => {
    await flushProducts([buildProduct({ image_url: '/storage/products/old.jpg' })]);

    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    const input = (fixture.nativeElement as HTMLElement).querySelector(
      '#product-image',
    ) as HTMLInputElement;
    const photo = new File(['photo'], 'fil-de-fer.jpg', { type: 'image/jpeg' });

    Object.defineProperty(input, 'files', { value: [photo], configurable: true });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    submitForm();

    const request = httpMock.expectOne(isProductResourceRequest);
    const body = request.request.body as FormData;

    expect(request.request.method).toBe('PUT');
    expect(body.get('is_active')).toBe('1');
    expect(body.get('remove_image')).toBe('0');
    expect(body.get('image') instanceof File).toBe(true);

    request.flush({ data: buildProduct({ image_url: '/storage/products/new.jpg' }) });

    await settle();

    httpMock.expectOne(isCatalogRequest).flush(buildPage([buildProduct()]));
    await settle();
  });

  it('should send an inactive product with its photo as a Laravel boolean zero', async () => {
    await flushProducts([
      buildProduct({ name: 'Fil de fer', is_active: false, image_url: '/storage/products/old.jpg' }),
    ]);

    buttonByLabel('Modifier Fil de fer')?.click();
    fixture.detectChanges();
    const input = (fixture.nativeElement as HTMLElement).querySelector(
      '#product-image',
    ) as HTMLInputElement;
    const photo = new File(['photo'], 'fil-de-fer.png', { type: 'image/png' });

    Object.defineProperty(input, 'files', { value: [photo], configurable: true });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    submitForm();

    const request = httpMock.expectOne(isProductResourceRequest);
    const body = request.request.body as FormData;

    expect(body.get('is_active')).toBe('0');
    expect(body.get('image') instanceof File).toBe(true);

    request.flush({ data: buildProduct({ name: 'Fil de fer', is_active: false }) });

    await settle();

    httpMock
      .expectOne(isCatalogRequest)
      .flush(buildPage([buildProduct({ name: 'Fil de fer', is_active: false })]));
    await settle();
  });

  it('should preserve the inactive state when editing without a new photo', async () => {
    await flushProducts([buildProduct({ name: 'Fil de fer', is_active: false })]);

    buttonByLabel('Modifier Fil de fer')?.click();
    fixture.detectChanges();
    submitForm();

    const request = httpMock.expectOne(isProductResourceRequest);
    const body = request.request.body as FormData;

    expect(body.get('is_active')).toBe('0');
    expect(body.get('image')).toBeNull();
    expect(body.get('remove_image')).toBe('0');

    request.flush({ data: buildProduct({ name: 'Fil de fer', is_active: false }) });

    await settle();

    httpMock
      .expectOne(isCatalogRequest)
      .flush(buildPage([buildProduct({ name: 'Fil de fer', is_active: false })]));
    await settle();
  });

  it('should display the server error when the modification fails', async () => {
    await flushProducts([buildProduct()]);

    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    submitForm();

    httpMock
      .expectOne(isProductResourceRequest)
      .flush(
        { message: 'Cette référence (SKU) est déjà utilisée.' },
        { status: 422, statusText: 'Unprocessable Entity' },
      );

    await settle();

    expect(dialog()).toBeTruthy();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Cette référence (SKU) est déjà utilisée.',
    );
  });

  it('should show a photo-specific error for an unsupported local file', async () => {
    await flushProducts([buildProduct()]);

    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();

    const input = (fixture.nativeElement as HTMLElement).querySelector(
      '#product-image',
    ) as HTMLInputElement;
    const invalid = new File(['image'], 'photo.gif', { type: 'image/gif' });

    Object.defineProperty(input, 'files', { value: [invalid], configurable: true });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(dialog()?.textContent).toContain('La photo doit être au format JPEG, PNG ou WebP.');
    expect(input.value).toBe('');
  });

  it('should clear a rejected photo after an API error and allow a retry', async () => {
    await flushProducts([buildProduct({ image_url: '/storage/products/old.jpg' })]);

    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const input = element.querySelector('#product-image') as HTMLInputElement;
    const photo = new File(['photo'], 'new.jpg', { type: 'image/jpeg' });

    Object.defineProperty(input, 'files', { value: [photo], configurable: true });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    submitForm();

    const failed = httpMock.expectOne(isProductResourceRequest);

    expect((failed.request.body as FormData).get('image') instanceof File).toBe(true);

    failed.flush(
      {
        message: 'La photo n’a pas pu être normalisée.',
        errors: { image: ['La photo n’a pas pu être normalisée.'] },
      },
      { status: 422, statusText: 'Unprocessable Entity' },
    );

    await settle();

    expect(dialog()?.textContent).toContain('La photo n’a pas pu être normalisée.');
    expect(input.value).toBe('');
    expect(element.querySelector('img[alt="Aperçu de la photo"]')?.getAttribute('src')).toContain(
      'old.jpg',
    );

    submitForm();

    const retry = httpMock.expectOne(isProductResourceRequest);

    expect((retry.request.body as FormData).get('image')).toBeNull();

    retry.flush({ data: buildProduct({ image_url: '/storage/products/old.jpg' }) });

    await settle();
  });

  it('should clear the file input when cancelling a selected photo', async () => {
    await flushProducts([buildProduct()]);

    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();

    const input = (fixture.nativeElement as HTMLElement).querySelector(
      '#product-image',
    ) as HTMLInputElement;
    const photo = new File(['photo'], 'new.png', { type: 'image/png' });

    Object.defineProperty(input, 'files', { value: [photo], configurable: true });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(input.value).toBe('');

    buttonByText('Annuler le changement', dialog() as HTMLElement)?.click();
    fixture.detectChanges();

    expect(input.value).toBe('');
    expect(dialog()?.textContent).not.toContain('Annuler le changement');
  });

  it('should ask for confirmation before deleting a product', async () => {
    await flushProducts([buildProduct()]);

    buttonByLabel('Supprimer Perceuse à percussion 800W')?.click();
    fixture.detectChanges();

    expect(httpMock.match(isProductResourceRequest)).toHaveLength(0);
    expect(confirmation()?.textContent).toContain('Supprimer ce produit ?');
    expect(confirmation()?.textContent).toContain('Perceuse à percussion 800W');

    buttonByText('Annuler', confirmation() as HTMLElement)?.click();
    fixture.detectChanges();

    expect(confirmation()).toBeNull();
    expect(httpMock.match(isProductResourceRequest)).toHaveLength(0);
  });

  it('should delete the confirmed product and refresh the catalogue', async () => {
    await flushProducts([buildProduct()]);

    buttonByLabel('Supprimer Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    buttonByText('Supprimer', confirmation() as HTMLElement)?.click();
    fixture.detectChanges();

    const request = httpMock.expectOne(isProductResourceRequest);

    expect(request.request.method).toBe('DELETE');
    expect(buttonByText('Suppression…', confirmation() as HTMLElement)?.disabled).toBe(true);

    request.flush({ message: 'Produit supprimé.' });

    await settle();

    expect(confirmation()).toBeNull();
    expect(toastService.toasts()[0].type).toBe('success');
    expect(toastService.toasts()[0].message).toContain('Perceuse à percussion 800W');

    httpMock.expectOne(isCatalogRequest).flush(buildPage([]));

    await settle();

    expect(rows()).toHaveLength(0);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Aucun produit dans le catalogue',
    );
  });

  it('should offer deactivation when the backend reports product history', async () => {
    await offerDeactivation();

    expect(confirmation()).toBeNull();
    expect(deactivation()?.textContent).toContain('Produit non supprimable');
    expect(deactivation()?.textContent).toContain('Souhaitez-vous le désactiver à la place ?');
    expect(buttonByText('Désactiver le produit', deactivation() as HTMLElement)).toBeTruthy();
    expect(buttonByText('Annuler', deactivation() as HTMLElement)).toBeTruthy();
    expect(toastService.toasts()).toHaveLength(0);
  });

  it('should cancel deactivation without changing the product', async () => {
    await offerDeactivation();
    const trigger = buttonByLabel('Supprimer Perceuse à percussion 800W');

    buttonByText('Annuler', deactivation() as HTMLElement)?.click();
    fixture.detectChanges();

    expect(deactivation()).toBeNull();
    expect(httpMock.match(isProductResourceRequest)).toHaveLength(0);
    expect(document.activeElement).toBe(trigger);
  });

  it('should verify existence then send only is_active false on confirmation', async () => {
    await offerDeactivation();

    buttonByText('Désactiver le produit', deactivation() as HTMLElement)?.click();
    fixture.detectChanges();

    const verification = httpMock.expectOne(isProductResourceRequest);

    expect(verification.request.method).toBe('GET');
    verification.flush({ data: buildProduct({ is_active: true }) });
    await settle();

    const update = httpMock.expectOne(isProductResourceRequest);

    expect(update.request.method).toBe('PUT');
    expect(Array.from((update.request.body as FormData).keys())).toEqual(['is_active']);
    expect((update.request.body as FormData).get('is_active')).toBe('0');
    expect(buttonByText('Désactivation…', deactivation() as HTMLElement)?.disabled).toBe(true);

    update.flush({ data: buildProduct({ is_active: false }) });
    await settle();

    expect(deactivation()).toBeNull();
    expect(toastService.toasts()[0].type).toBe('success');
    expect(toastService.toasts()[0].message).toContain('désactivé avec succès');

    httpMock.expectOne(isCatalogRequest).flush(buildPage([buildProduct({ is_active: false })]));
    await settle();

    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain('Inactif');
  });

  it('should keep the product and show the real error when deactivation fails', async () => {
    await offerDeactivation();

    buttonByText('Désactiver le produit', deactivation() as HTMLElement)?.click();
    httpMock.expectOne(isProductResourceRequest).flush({ data: buildProduct() });
    await settle();

    httpMock.expectOne(isProductResourceRequest).flush(
      { message: 'La référence (SKU) est déjà utilisée.' },
      { status: 422, statusText: 'Unprocessable Entity' },
    );
    await settle();

    expect(deactivation()?.textContent).toContain('La référence (SKU) est déjà utilisée.');
    expect(toastService.toasts()[0].type).toBe('error');
    expect(toastService.toasts()[0].message).toBe('La référence (SKU) est déjà utilisée.');

    buttonByText('Annuler', deactivation() as HTMLElement)?.click();
    fixture.detectChanges();
  });

  it('should not send a second request when deactivation is clicked twice', async () => {
    await offerDeactivation();
    const action = buttonByText('Désactiver le produit', deactivation() as HTMLElement);

    action?.click();
    action?.click();
    fixture.detectChanges();

    const verificationRequests = httpMock.match(isProductResourceRequest);

    expect(verificationRequests).toHaveLength(1);
    verificationRequests[0].flush({ data: buildProduct() });
    await settle();
    httpMock.expectOne(isProductResourceRequest).flush({ data: buildProduct({ is_active: false }) });
    await settle();

    httpMock.expectOne(isCatalogRequest).flush(buildPage([buildProduct({ is_active: false })]));
    await settle();
  });

  it('should not deactivate a product that is already inactive', async () => {
    await offerDeactivation();

    buttonByText('Désactiver le produit', deactivation() as HTMLElement)?.click();
    httpMock.expectOne(isProductResourceRequest).flush({
      data: buildProduct({ name: 'Perceuse à percussion 800W', is_active: false }),
    });
    await settle();

    expect(httpMock.match(isProductResourceRequest)).toHaveLength(0);
    expect(toastService.toasts()[0].type).toBe('info');
    expect(toastService.toasts()[0].message).toContain('déjà inactif');
    expect(deactivation()).toBeNull();

    httpMock.expectOne(isCatalogRequest).flush(buildPage([buildProduct({ is_active: false })]));
    await settle();
  });

  it('should not offer deactivation for an unrelated deletion error', async () => {
    await flushProducts([buildProduct()]);

    buttonByLabel('Supprimer Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    buttonByText('Supprimer', confirmation() as HTMLElement)?.click();
    fixture.detectChanges();

    httpMock.expectOne(isProductResourceRequest).flush(
      { message: 'Erreur serveur inattendue.' },
      { status: 500, statusText: 'Internal Server Error' },
    );
    await settle();

    expect(confirmation()?.textContent).toContain('Erreur serveur inattendue.');
    expect(deactivation()).toBeNull();
    expect(toastService.toasts()[0].type).toBe('error');
    expect(toastService.toasts()[0].message).toBe('Erreur serveur inattendue.');

    buttonByText('Annuler', confirmation() as HTMLElement)?.click();
    fixture.detectChanges();
  });

  it('should focus the deactivation action, trap Tab and restore focus on Escape', async () => {
    await offerDeactivation();
    const trigger = buttonByLabel('Supprimer Perceuse à percussion 800W');

    expect(document.activeElement).toBe(buttonByText('Désactiver le produit', deactivation() as HTMLElement));

    const dialog = deactivation() as HTMLElement;
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(buttonByText('Annuler', dialog));

    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(buttonByText('Désactiver le produit', dialog));

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(deactivation()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('should not let an unauthorized user open the deletion confirmation', async () => {
    roles.set(['Employé']);
    await flushProducts([buildProduct()]);

    const trigger = buttonByLabel('Supprimer Perceuse à percussion 800W');

    expect(trigger).toBeNull();
    expect(confirmation()).toBeNull();
    expect(deactivation()).toBeNull();
    expect(httpMock.match(isProductResourceRequest)).toHaveLength(0);
  });

  it('should replace a broken catalogue photo with the initial placeholder', async () => {
    await flushProducts([buildProduct({ image_url: '/storage/products/photo.jpg' })]);

    const element = fixture.nativeElement as HTMLElement;
    const image = element.querySelector<HTMLImageElement>('tbody img[alt="Perceuse à percussion 800W"]');

    expect(image).toBeTruthy();

    image?.dispatchEvent(new Event('error'));
    fixture.detectChanges();

    expect(element.querySelector('tbody img')).toBeNull();
    expect(rows()[0].textContent).toContain('P');
  });

  it('should retry catalogue photos after a reload', async () => {
    await flushProducts([buildProduct({ image_url: '/storage/products/old.jpg' })]);

    const element = fixture.nativeElement as HTMLElement;
    const image = element.querySelector<HTMLImageElement>('tbody img');

    image?.dispatchEvent(new Event('error'));
    fixture.detectChanges();

    expect(element.querySelector('tbody img')).toBeNull();

    await reloadProducts([buildProduct({ image_url: '/storage/products/new.jpg' })]);

    expect(element.querySelector<HTMLImageElement>('tbody img')?.getAttribute('src')).toContain(
      'new.jpg',
    );
  });

  const photoFormats = [
    ['portrait', '/storage/products/portrait.jpg'],
    ['paysage', '/storage/products/landscape.jpg'],
    ['carrée', '/storage/products/square.png'],
    ['très petite', '/storage/products/tiny.webp'],
    ['grandes dimensions', '/storage/products/large.jpg'],
  ] as const;

  for (const [format, imageUrl] of photoFormats) {
    it(`should fit a ${format} photo in the product list`, async () => {
      await flushProducts([buildProduct({ image_url: imageUrl })]);

      const image = (fixture.nativeElement as HTMLElement).querySelector<HTMLImageElement>(
        'tbody img',
      );

      expect(image?.getAttribute('src')).toBe(imageUrl);
      expect(image?.classList.contains('product-image')).toBe(true);
      expect(image?.parentElement?.classList.contains('h-10')).toBe(true);
      expect(image?.parentElement?.classList.contains('w-10')).toBe(true);
      expect(image?.getAttribute('loading')).toBe('lazy');
    });
  }

  it('should show a neutral placeholder when a product photo is absent', async () => {
    await flushProducts([buildProduct({ image_url: null })]);

    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('tbody img')).toBeNull();
    expect(element.querySelector('tbody [title="Photo indisponible"]')).toBeTruthy();
  });

  it('should show a neutral preview placeholder when creating a product', async () => {
    await flushProducts([buildProduct()]);

    openModal();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(dialog()?.querySelector('img[alt="Aperçu de la photo"]')).toBeNull();
    expect(dialog()?.textContent).toContain('Photo');
  });

  it('should fit and display the preview when editing a product photo', async () => {
    await flushProducts([buildProduct({ image_url: '/storage/products/portrait.jpg' })]);

    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    const preview = dialog()?.querySelector<HTMLImageElement>('img[alt="Aperçu de la photo"]');

    expect(preview?.getAttribute('src')).toContain('portrait.jpg');
    expect(preview?.classList.contains('product-image')).toBe(true);
  });

  it('should replace an inaccessible edit preview with a fallback', async () => {
    await flushProducts([buildProduct({ image_url: '/storage/products/broken.jpg' })]);

    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    const preview = dialog()?.querySelector<HTMLImageElement>('img[alt="Aperçu de la photo"]');

    preview?.dispatchEvent(new Event('error'));
    fixture.detectChanges();

    expect(dialog()?.querySelector('img[alt="Aperçu de la photo"]')).toBeNull();
    expect(dialog()?.querySelector('[title="Photo indisponible"]')).toBeTruthy();
    expect(dialog()).toBeTruthy();
  });

  it('should request a limited page and navigate between catalogue pages', async () => {
    const firstPage = buildPageWithMeta([buildProduct()], 1, 3, 45);

    await flushPage(firstPage);

    const initialRequest = httpMock.match(isCatalogRequest);
    expect(initialRequest).toHaveLength(0);

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Page 1 sur 3');

    buttonByText('Suivant', element)?.click();
    fixture.detectChanges();

    const pageTwoRequest = httpMock.expectOne(isCatalogRequest);
    expect(pageTwoRequest.request.params.get('page')).toBe('2');
    expect(pageTwoRequest.request.params.get('per_page')).toBe('20');

    pageTwoRequest.flush(
      buildPageWithMeta(
        [buildProduct({ id: 21, sku: 'PRD-0021', name: 'Vis à bois 5×60' })],
        2,
        3,
        45,
      ),
    );
    await settle();

    expect(rows()).toHaveLength(1);
    expect(element.textContent).toContain('Vis à bois 5×60');
    expect(element.textContent).toContain('Page 2 sur 3');

    buttonByText('Précédent', element)?.click();
    fixture.detectChanges();

    const pageOneRequest = httpMock.expectOne(isCatalogRequest);
    expect(pageOneRequest.request.params.get('page')).toBe('1');

    pageOneRequest.flush(firstPage);
    await settle();

    expect(rows()).toHaveLength(1);
    expect(element.textContent).toContain('Perceuse à percussion 800W');
    expect(element.textContent).toContain('Page 1 sur 3');
  });

  it('should reset to the first page when a search is entered from page two', async () => {
    await flushPage(buildPageWithMeta([buildProduct()], 1, 3, 45));

    const element = fixture.nativeElement as HTMLElement;
    buttonByText('Suivant', element)?.click();
    fixture.detectChanges();
    httpMock
      .expectOne(isCatalogRequest)
      .flush(buildPageWithMeta([buildProduct({ id: 21, name: 'Vis à bois 5×60' })], 2, 3, 45));
    await settle();

    const input = element.querySelector('input[type="search"]') as HTMLInputElement;
    input.value = 'perceuse';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    await new Promise((resolve) => setTimeout(resolve, 200));
    await settle();

    const request = httpMock.expectOne(isCatalogRequest);
    expect(request.request.params.get('page')).toBe('1');
    expect(request.request.params.get('search')).toBe('perceuse');

    request.flush(buildPage([buildProduct()]));
    await settle();

    expect(rows()).toHaveLength(1);
    expect(element.textContent).toContain('Perceuse à percussion 800W');
  });

  it('should keep the creation modal open and ignore close attempts while saving', async () => {
    await flushProducts([buildProduct()]);
    openModal();
    fillForm();
    submitForm();

    const request = httpMock.expectOne(isCatalogRequest);
    expect(request.request.method).toBe('POST');

    const currentDialog = dialog() as HTMLElement;
    expect(currentDialog.textContent).toContain('Enregistrement en cours');
    expect(buttonByLabel('Fermer la modale')?.disabled).toBe(true);

    buttonByLabel('Fermer la modale')?.click();
    buttonByText('Annuler', currentDialog)?.click();
    currentDialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    currentDialog.parentElement?.click();
    fixture.detectChanges();

    expect(dialog()).toBeTruthy();
    expect(httpMock.match(isCatalogRequest)).toHaveLength(0);

    request.flush(
      { message: 'Erreur interne du serveur.' },
      { status: 500, statusText: 'Server Error' },
    );
    await settle();

    expect(dialog()).toBeTruthy();
    buttonByLabel('Fermer la modale')?.click();
    fixture.detectChanges();
    expect(dialog()).toBeNull();
  });

  it('should keep the edit modal open while its update request is in flight', async () => {
    await flushProducts([buildProduct()]);
    buttonByLabel('Modifier Perceuse à percussion 800W')?.click();
    fixture.detectChanges();
    setField('#product-name', 'Perceuse 1000W');
    submitForm();

    const request = httpMock.expectOne(isProductResourceRequest);
    expect(request.request.method).toBe('PUT');

    const currentDialog = dialog() as HTMLElement;
    currentDialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    currentDialog.parentElement?.click();
    fixture.detectChanges();

    expect(dialog()).toBeTruthy();
    expect(currentDialog.textContent).toContain('Enregistrement en cours');

    request.flush({ data: buildProduct({ name: 'Perceuse 1000W' }) });
    await settle();

    expect(dialog()).toBeNull();
  });
});
