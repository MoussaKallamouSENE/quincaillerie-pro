import { registerLocaleData } from '@angular/common';
import localeFr from '@angular/common/locales/fr';
import { HttpRequest, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { LOCALE_ID } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ToastService } from '../../core/toast/toast-service';
import { CashSession } from '../../services/cash.model';
import { Customer, CustomersPage } from '../../services/customer.model';
import { Expense, ExpensesPage } from '../../services/expense.model';
import { Product, ProductsPage } from '../../services/product.model';
import { Sale } from '../../services/sale.model';
import { POS_CART_STORAGE_KEY, Pos } from './pos';

// L'application s'execute en francais (`app.config.ts`) : les specs doivent
// reproduire cette locale pour que les montants soient formates pareil.
registerLocaleData(localeFr);

/**
 * Remplace les espaces typographiques par une espace normale.
 *
 * En locale francaise, le separateur de milliers est une espace fine
 * insecable (U+202F) : sans cette normalisation, les montants formates ne
 * sont pas comparables a une chaine ecrite a la main.
 */
function normalizeSpaces(text: string): string {
  return text.replace(/[\u00a0\u202f]/g, ' ');
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

interface CartLineSnapshot {
  readonly product: Product;
  readonly quantity: number;
  readonly unitPrice: number;
}

interface PendingStockCallbackSnapshot {
  readonly attempt: unknown;
  readonly run: (products: Product[]) => void;
}

interface PosInternals {
  readonly cart: () => CartLineSnapshot[];
  readonly selectedCustomerId: () => number | null;
  readonly paymentMethod: () => string;
  readonly receivedAmount: () => number;
  readonly paymentReference: () => string;
  readonly verifyingPrices: () => boolean;
  readonly saleRequestSent: () => boolean;
  readonly activePriceAttempt: () => unknown | null;
  readonly pendingStockCallbacks: PendingStockCallbackSnapshot[];
  readonly onCancelPriceReview: () => void;
  readonly refreshCartStock: (force: boolean) => void;
  readonly verifyPrices: (
    lines: CartLineSnapshot[],
    confirmed: boolean,
    force?: boolean,
  ) => void;
  readonly flushStockCallbacks: (products: Product[]) => void;
}

function buildProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 1,
    sku: 'BOUL-M8',
    name: 'Boulon M8',
    category: { id: 1, name: 'Fixations' },
    unit: { id: 1, name: 'Pièce', symbol: 'pce' },
    purchase_price: '150.00',
    sale_price: '250.00',
    stock_quantity: 100,
    min_stock_alert: 10,
    is_active: true,
    is_low_stock: false,
    ...overrides,
  };
}

function buildProductsPage(data: Product[]): ProductsPage {
  return {
    data,
    meta: {
      current_page: 1,
      from: data.length ? 1 : null,
      last_page: 1,
      per_page: 100,
      to: data.length ? data.length : null,
      total: data.length,
    },
  };
}

/** Page partielle d'un catalogue pagine, pour simuler plus de 100 produits. */
function buildPaginatedProductsPage(data: Product[], lastPage: number): ProductsPage {
  return buildCataloguePageAt(data, 1, lastPage, lastPage * 100);
}

function buildCataloguePageAt(
  data: Product[],
  currentPage: number,
  lastPage: number,
  total: number,
): ProductsPage {
  return {
    data,
    meta: {
      current_page: currentPage,
      from: data.length ? (currentPage - 1) * 100 + 1 : null,
      last_page: lastPage,
      per_page: 100,
      to: data.length ? (currentPage - 1) * 100 + data.length : null,
      total,
    },
  };
}

function buildCustomer(overrides: Partial<Customer> = {}): Customer {
  return {
    id: 3,
    name: 'Client Passage',
    phone: '+221 77 512 34 56',
    email: 'contact@clientpassage.sn',
    address: 'Dakar Plateau',
    credit_limit: '500000.00',
    outstanding_balance: '0.00',
    is_active: true,
    ...overrides,
  };
}

function buildCustomersPage(data: Customer[]): CustomersPage {
  return {
    data,
    meta: {
      current_page: 1,
      from: data.length ? 1 : null,
      last_page: 1,
      per_page: 100,
      to: data.length ? data.length : null,
      total: data.length,
    },
  };
}

function buildExpense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: 4,
    cash_session_id: 7,
    user_id: 1,
    name: 'Transport livraison',
    amount: '1000.00',
    date: '2026-10-22',
    created_at: '2026-10-22T09:00:00+00:00',
    updated_at: '2026-10-22T09:00:00+00:00',
    ...overrides,
  };
}

function buildExpensesPage(data: Expense[], total = '0.00'): ExpensesPage {
  return {
    data,
    meta: {
      cash_session_id: 7,
      count: data.length,
      total,
    },
  };
}

function buildCashSession(overrides: Partial<CashSession> = {}): CashSession {
  return {
    id: 7,
    user_id: 1,
    opening_balance: '50000.00',
    closing_balance: null,
    status: 'open',
    opened_at: '2026-10-22T08:00:00+00:00',
    closed_at: null,
    expected_cash: '50000.00',
    cash_received: '0.00',
    expenses_total: '0.00',
    refunds_total: '0.00',
    difference: null,
    opening_difference: null,
    ...overrides,
  };
}

function buildSale(overrides: Partial<Sale> = {}): Sale {
  return {
    id: 12,
    reference: 'VTE-000012',
    customer_id: null,
    customer_name: null,
    user_id: 1,
    user_name: 'Vendeur',
    cash_session_id: 7,
    total_amount: '500.00',
    paid_amount: '500.00',
    pending_amount: '0.00',
    available_due: '0.00',
    balance_due: '0.00',
    payment_status: 'paid',
    items: [],
    payments: [],
    created_at: '2026-10-22T09:00:00+00:00',
    updated_at: '2026-10-22T09:00:00+00:00',
    ...overrides,
  };
}

describe('Pos', () => {
  let fixture: ComponentFixture<Pos>;
  let httpMock: HttpTestingController;
  let toastService: ToastService;
  let catalogueProducts: Product[] = [];

  /** Requete de la session de caisse courante. */
  const isCurrentSessionRequest = (request: HttpRequest<unknown>) =>
    request.url.endsWith('/api/cash-sessions/current');

  /** Requete d'ouverture de la caisse. */
  const isOpenSessionRequest = (request: HttpRequest<unknown>) =>
    request.url.endsWith('/api/cash-sessions/open');

  /** Requete de cloture de la caisse. */
  const isCloseSessionRequest = (request: HttpRequest<unknown>) =>
    request.url.endsWith('/api/cash-sessions/close');

  /** Requete du catalogue produits. */
  const isProductsRequest = (request: HttpRequest<unknown>) =>
    request.url.endsWith('/api/products');

  /** Requete du fichier clients. */
  const isCustomersRequest = (request: HttpRequest<unknown>) =>
    request.url.endsWith('/api/customers');

  /** Requete d'enregistrement d'une vente. */
  const isSalesRequest = (request: HttpRequest<unknown>) => request.url.endsWith('/api/sales');

  const isPriceCheckRequest = (request: HttpRequest<unknown>) =>
    request.method === 'GET' && /\/api\/products\/\d+$/.test(request.url);

  /** Requete de la liste des depenses de la session (GET). */
  const isExpensesRequest = (request: HttpRequest<unknown>) =>
    request.url.endsWith('/api/expenses') && request.method === 'GET';

  /** Requete d'enregistrement d'une depense (POST). */
  const isCreateExpenseRequest = (request: HttpRequest<unknown>) =>
    request.url.endsWith('/api/expenses') && request.method === 'POST';

  /**
   * Laisse les reponses HTTP et les signaux se propager.
   *
   * `fixture.whenStable()` ne peut pas etre utilise ici : les ressources
   * `httpResource` (catalogue, clients) laissent des requetes en attente, qui
   * bloqueraient l'attente.
   */
  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }

  /** Repond a la verification de la session et stabilise la vue. */
  async function flushSession(session: CashSession | null): Promise<void> {
    httpMock.expectOne(isCurrentSessionRequest).flush({ data: session });
    await settle();
  }

  /** Repond au catalogue et au fichier clients, puis stabilise la vue. */
  async function flushCatalogue(products: Product[] = []): Promise<void> {
    await flushCatalogueWithPage(buildProductsPage(products));
  }

  async function flushCatalogueWithPage(page: ProductsPage): Promise<void> {
    catalogueProducts = page.data;
    await settle();
    httpMock.expectOne(isProductsRequest).flush(page);
    httpMock.expectOne(isCustomersRequest).flush(buildCustomersPage([buildCustomer()]));
    await settle();
  }

  /** Recharge le catalogue avec une page arbitraire, sans toucher aux clients. */
  async function refreshCataloguePage(page: ProductsPage): Promise<void> {
    catalogueProducts = page.data;
    (
      fixture.componentInstance as unknown as { reloadCatalogue: () => void }
    ).reloadCatalogue();
    await settle();
    httpMock.expectOne(isProductsRequest).flush(page);
    await settle();
  }

  /** Recharge le catalogue avec une nouvelle liste, sans toucher aux clients. */
  async function refreshCatalogue(products: Product[]): Promise<void> {
    await refreshCataloguePage(buildProductsPage(products));
  }

  async function flushPriceChecks(products: Product[] = catalogueProducts): Promise<void> {
    const requests = httpMock.match(isPriceCheckRequest);

    for (const request of requests) {
      const id = Number(request.request.url.split('/').pop());
      const product =
        products.find((candidate) => candidate.id === id) ?? buildProduct({ id });
      request.flush({ data: product });
    }

    await settle();
  }

  async function validateSale(): Promise<void> {
    buttonStartingWith('Valider la vente')?.click();
    fixture.detectChanges();
    await settle();
    await flushPriceChecks();
  }

  function posInternals(): PosInternals {
    return fixture.componentInstance as unknown as PosInternals;
  }

  async function startChangedPriceReview(price = '300.00'): Promise<void> {
    buttonStartingWith('Valider la vente')?.click();
    fixture.detectChanges();
    await settle();
    await flushPriceChecks([buildProduct({ sale_price: price })]);
  }

  /** Repond a l'encart des depenses de la session. */
  async function flushExpenses(data: Expense[] = [], total = '0.00'): Promise<void> {
    await settle();
    httpMock.expectOne(isExpensesRequest).flush(buildExpensesPage(data, total));
    await settle();
  }

  /** Saisit un terme dans la barre de recherche et repond au catalogue filtre. */
  async function search(term: string): Promise<void> {
    const input = (fixture.nativeElement as HTMLElement).querySelector(
      'input[type="search"]',
    ) as HTMLInputElement;

    input.value = term;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await settle();

    const normalizedTerm = normalize(term);
    const matches = catalogueProducts.filter(
      (product) =>
        normalize(product.name).includes(normalizedTerm) ||
        normalize(product.sku).includes(normalizedTerm),
    );

    const request = httpMock.expectOne(isProductsRequest);
    expect(request.request.params.get('page')).toBe('1');
    expect(request.request.params.get('per_page')).toBe('100');
    request.flush(buildProductsPage(matches));
    await settle();
  }

  function normalize(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  /** Modale de la caisse, si elle est affichee (le panneau du panier est aussi un dialog). */
  function dialog(): HTMLElement | null {
    return (fixture.nativeElement as HTMLElement).querySelector(
      '[role="dialog"]:not([aria-label="Panier"])',
    );
  }

  /** Bouton dont le libelle commence par le texte donne. */
  function buttonStartingWith(text: string): HTMLButtonElement | undefined {
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(
      (candidate) => candidate.textContent?.includes(text),
    ) as HTMLButtonElement | undefined;
  }

  /** Bouton designe par son libelle accessible. */
  function buttonByLabel(label: string): HTMLButtonElement | undefined {
    return (fixture.nativeElement as HTMLElement).querySelector(`button[aria-label="${label}"]`) as
      HTMLButtonElement | undefined;
  }

  /** Ouvre le panneau du panier s'il est encore ferme (l'ajout d'un produit l'ouvre deja). */
  function openCartPanel(): void {
    const tab = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      'button[aria-haspopup="dialog"]',
    );

    if (tab?.getAttribute('aria-expanded') !== 'true') {
      tab?.click();
      fixture.detectChanges();
    }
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

  /** Soumet le formulaire d'ouverture de la caisse. */
  function submitOpeningForm(): void {
    const form = (fixture.nativeElement as HTMLElement).querySelector('form') as HTMLFormElement;

    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
  }

  function persistedLine(product: Product, quantity: number, unitPrice = Number(product.sale_price)) {
    return { product, quantity, unitPrice };
  }

  function readStoredCarts(): {
    active: Array<{ product: Product; quantity: number; unitPrice: number }>;
    held: Array<Array<{ product: Product; quantity: number; unitPrice: number }>>;
  } {
    const raw = localStorage.getItem(POS_CART_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;

    return {
      active: parsed?.active ?? [],
      held: parsed?.held ?? [],
    };
  }

  async function restartWithStoredCarts(state: unknown): Promise<void> {
    httpMock.expectOne(isCurrentSessionRequest).flush({ data: null });
    fixture.destroy();

    if (state === null) {
      localStorage.removeItem(POS_CART_STORAGE_KEY);
    } else {
      localStorage.setItem(
        POS_CART_STORAGE_KEY,
        typeof state === 'string' ? state : JSON.stringify(state),
      );
    }

    fixture = TestBed.createComponent(Pos);
    fixture.detectChanges();
  }

  beforeEach(async () => {
    localStorage.clear();

    await TestBed.configureTestingModule({
      imports: [Pos],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: LOCALE_ID, useValue: 'fr-FR' },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(Pos);
    httpMock = TestBed.inject(HttpTestingController);
    toastService = TestBed.inject(ToastService);

    // Rendu initial : la session de caisse est verifiee par le composant.
    fixture.detectChanges();
  });

  afterEach(() => {
    httpMock.match(isCurrentSessionRequest).forEach((request) => request.flush({ data: null }));
    httpMock.match(isProductsRequest).forEach((request) => request.flush(buildProductsPage([])));
    httpMock.match(isCustomersRequest).forEach((request) => request.flush(buildCustomersPage([])));
    httpMock
      .match(isOpenSessionRequest)
      .forEach((request) => request.flush({ data: buildCashSession() }));
    httpMock
      .match(isCloseSessionRequest)
      .forEach((request) => request.flush({ data: buildCashSession({ status: 'closed' }) }));
    httpMock
      .match(isPriceCheckRequest)
      .forEach((request) => request.flush({ data: buildProduct() }));
    httpMock.match(isSalesRequest).forEach((request) => request.flush({ data: buildSale() }));
    httpMock.match(isExpensesRequest).forEach((request) => request.flush(buildExpensesPage([])));
    httpMock
      .match(isCreateExpenseRequest)
      .forEach((request) => request.flush({ data: buildExpense() }));
  });

  it('should create', () => {
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('should check the cash session when the screen opens', () => {
    httpMock.expectOne(isCurrentSessionRequest);
  });

  it('should display a blocking modal when no cash session is open', async () => {
    await flushSession(null);

    const element = fixture.nativeElement as HTMLElement;

    expect(dialog()).toBeTruthy();
    expect(element.textContent).toContain('Ouvrir la caisse');
    expect(element.textContent).toContain('Fond de caisse initial');
  });

  it('should open the cash session and display the catalogue', async () => {
    await flushSession(null);

    setField('#pos-opening-balance', '50000');
    submitOpeningForm();

    const request = httpMock.expectOne(isOpenSessionRequest);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ opening_balance: 50000 });

    request.flush({ data: buildCashSession() });
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    expect(dialog()).toBeNull();
    expect(element.textContent).toContain('Boulon M8');
    expect(element.textContent).toContain('Caisse ouverte');
  });

  it('should hide inactive products from the cashier catalogue', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([
      buildProduct({ id: 1, name: 'Boulon M8', sku: 'BOUL-M8' }),
      buildProduct({ id: 2, name: 'Vis inactive', sku: 'VIS-OFF', is_active: false }),
    ]);

    const element = fixture.nativeElement as HTMLElement;

    expect(element.textContent).toContain('Boulon M8');
    expect(element.textContent).not.toContain('Vis inactive');
    expect(buttonStartingWith('Vis inactive')).toBeUndefined();
  });

  it('should find the products by name or by SKU', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([
      buildProduct({ id: 1, name: 'Boulon M8', sku: 'BOUL-M8' }),
      buildProduct({ id: 2, name: 'Écrou M8', sku: 'ECRO-M8' }),
    ]);

    const element = fixture.nativeElement as HTMLElement;

    await search('boulon');
    expect(element.textContent).toContain('Boulon M8');
    expect(element.textContent).not.toContain('Écrou M8');

    await search('ECRO');
    expect(element.textContent).toContain('Écrou M8');
    expect(element.textContent).not.toContain('Boulon M8');
  });

  it('should add a product to the cart and update the total', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    openCartPanel();

    expect(normalizeSpaces(element.textContent ?? '')).toContain('250');

    // Le total general suit la quantite.
    const total = element.querySelector('[aria-live="polite"]')?.textContent ?? '';
    expect(normalizeSpaces(total)).toContain('250');
  });

  it('should refuse to add a product with a zero sale price', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct({ sale_price: '0.00' })]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    expect(toastService.toasts()[0]?.message).toContain('Le prix de « Boulon M8 » est invalide.');
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Panier (0)');
    expect(readStoredCarts().active).toHaveLength(0);
  });

  it('should refuse to add a product with a decimal sale price', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct({ sale_price: '250.50' })]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    expect(toastService.toasts()[0]?.message).toContain('Le prix de « Boulon M8 » est invalide.');
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Panier (0)');
    expect(readStoredCarts().active).toHaveLength(0);
  });

  it('should not add more units than the available stock', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct({ stock_quantity: 1 })]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    openCartPanel();

    buttonByLabel('Ajouter une unité de Boulon M8')?.click();
    fixture.detectChanges();

    expect(toastService.toasts()[0]?.message).toContain('Stock insuffisant');
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Total TTC');
    expect(normalizeSpaces(element.textContent ?? '')).toContain('250');
  });

  it('should record the sale and empty the cart', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    await validateSale();
    fixture.detectChanges();

    const request = httpMock.expectOne(isSalesRequest);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      customer_id: null,
      items: [{ product_id: 1, quantity: 1 }],
      payment: { method: 'cash', amount: 250 },
      idempotency_key: expect.any(String),
    });

    request.flush({ data: buildSale() });
    await settle();

    const total = element.querySelector('[aria-live="polite"]')?.textContent ?? '';
    expect(normalizeSpaces(total)).toContain('Total TTC 0 FCFA');
    expect(toastService.toasts()[0]?.message).toContain('VTE-000012');
  });

  it('should calculate change only for cash payments', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    openCartPanel();

    setField('#pos-received', '300');

    expect(normalizeSpaces(element.textContent ?? '')).toContain('Monnaie à rendre : 50 FCFA');

    for (const method of ['Wave', 'Orange Money']) {
      buttonStartingWith(method)?.click();
      fixture.detectChanges();

      setField('#pos-received', '300');

      expect(normalizeSpaces(element.textContent ?? '')).not.toContain('Monnaie à rendre');
    }
  });

  it('should reuse the same idempotency key when a failed sale is retried', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    await validateSale();
    fixture.detectChanges();

    const firstRequest = httpMock.expectOne(isSalesRequest);
    const firstKey = firstRequest.request.body.idempotency_key;
    firstRequest.flush(
      { message: 'Erreur temporaire.' },
      { status: 500, statusText: 'Server Error' },
    );
    await settle();

    openCartPanel();

    await validateSale();
    fixture.detectChanges();

    const secondRequest = httpMock.expectOne(isSalesRequest);

    expect(secondRequest.request.body.idempotency_key).toBe(firstKey);
    secondRequest.flush({ data: buildSale() });
    await settle();
  });

  it('should use a new key when the payment changes after a failed sale', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    await validateSale();
    fixture.detectChanges();

    const firstRequest = httpMock.expectOne(isSalesRequest);
    const firstKey = firstRequest.request.body.idempotency_key as string;
    firstRequest.flush(
      { message: 'Erreur temporaire.' },
      { status: 500, statusText: 'Server Error' },
    );
    await settle();

    openCartPanel();
    buttonStartingWith('Crédit')?.click();
    fixture.detectChanges();

    const customer = element.querySelector('#pos-customer') as HTMLSelectElement;
    customer.value = '3';
    customer.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    await validateSale();
    fixture.detectChanges();

    const retry = httpMock.expectOne(isSalesRequest);
    expect(retry.request.body.idempotency_key).not.toBe(firstKey);
    retry.flush({ data: buildSale() });
    await settle();
  });

  it('should not send a second sale while the first one is in flight', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    openCartPanel();

    await validateSale();
    fixture.detectChanges();

    await validateSale();
    fixture.detectChanges();

    const requests = httpMock.match(isSalesRequest);

    expect(requests.length).toBe(1);

    requests[0].flush({ data: buildSale() });
    await settle();
  });

  it('should show the sale success modal with the invoice button', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    openCartPanel();

    await validateSale();
    fixture.detectChanges();

    httpMock.expectOne(isSalesRequest).flush({ data: buildSale() });
    await settle();

    const text = normalizeSpaces(dialog()?.textContent ?? '');

    expect(text).toContain('Vente enregistrée');
    expect(text).toContain('VTE-000012');
    expect(text).toContain('500');
    expect(buttonStartingWith('Facture PDF')).toBeTruthy();

    buttonStartingWith('Nouvelle vente')?.click();
    fixture.detectChanges();

    expect(dialog()).toBeNull();
  });
it('should download the invoice of the sale that was just recorded', async () => {
    // jsdom n'implemente pas le telechargement de blob : les URL temporaires
    // et le clic sur le lien sont donc remplaces par des espions.

    const createObjectURL = vi.fn(() => 'blob:facture');
    const revokeObjectURL = vi.fn();

    Object.defineProperty(URL, 'createObjectURL', {
      value: createObjectURL,
      configurable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: revokeObjectURL,
      configurable: true,
    });

    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    openCartPanel();

    await validateSale();
    fixture.detectChanges();

    httpMock.expectOne(isSalesRequest).flush({ data: buildSale() });
    await settle();

    buttonStartingWith('Facture PDF')?.click();
    fixture.detectChanges();

    const request = httpMock.expectOne((candidate) =>
      candidate.url.endsWith('/api/sales/12/invoice'),
    );

    expect(request.request.method).toBe('GET');
    expect(request.request.responseType).toBe('blob');

    const pdf = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    request.flush(pdf);
    await settle();

    expect(createObjectURL).toHaveBeenCalledWith(pdf);
    expect(click).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:facture');

    click.mockRestore();
  });

  it('should refuse a credit sale without a customer', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    buttonStartingWith('Crédit')?.click();
    fixture.detectChanges();

    await validateSale();
    fixture.detectChanges();

    expect(element.textContent).toContain('Sélectionnez un client pour une vente partielle, à crédit ou avec un paiement Wave/Orange Money en attente.');
    httpMock.expectNone(isSalesRequest);
  });

  it('should send the customer and omit the payment for a credit sale', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    buttonStartingWith('Crédit')?.click();
    fixture.detectChanges();

    const select = element.querySelector('#pos-customer') as HTMLSelectElement;
    select.value = '3';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    await validateSale();
    fixture.detectChanges();

    const request = httpMock.expectOne(isSalesRequest);
    expect(request.request.body).toEqual({
      customer_id: 3,
      items: [{ product_id: 1, quantity: 1 }],
      idempotency_key: expect.any(String),
    });
  });

  it('should close the cash session and show the difference', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Clôturer la caisse')?.click();
    fixture.detectChanges();

    expect(dialog()).toBeTruthy();

    // La modale rappelle le total des ventes en especes de la session.
    expect(element.textContent).toContain('Encaissements en espèces de la session');
    expect(element.textContent).toContain('Montant compté en espèces');

    setField('#pos-closing-balance', '48000');

    const form = element.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const request = httpMock.expectOne(isCloseSessionRequest);
    expect(request.request.body).toEqual({ closing_balance: 48000 });

    request.flush({
      data: buildCashSession({
        status: 'closed',
        closing_balance: '48000.00',
        cash_received: '5000.00',
        expenses_total: '0.00',
    refunds_total: '0.00',
        expected_cash: '55000.00',
        difference: '-7000.00',
        opening_difference: '-2000.00',
      }),
    });
    await settle();

    expect(element.textContent).toContain('Caisse clôturée');
    expect(normalizeSpaces(element.textContent ?? '')).toContain('-7 000 FCFA');

    // Un ecart negatif est signale en rouge.
    const toast = toastService.toasts()[0];
    expect(normalizeSpaces(toast?.message ?? '')).toBe(
      'Caisse clôturée avec succès. Écart : -7 000 FCFA',
    );
    expect(toast?.type).toBe('error');
  });

  it('should report a positive difference after closing the cash session', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([]);

    buttonStartingWith('Clôturer la caisse')?.click();
    fixture.detectChanges();

    setField('#pos-closing-balance', '56000');

    const form = (fixture.nativeElement as HTMLElement).querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const request = httpMock.expectOne(isCloseSessionRequest);
    request.flush({
      data: buildCashSession({
        status: 'closed',
        closing_balance: '56000.00',
        cash_received: '5000.00',
        expenses_total: '0.00',
    refunds_total: '0.00',
        expected_cash: '55000.00',
        difference: '1000.00',
        opening_difference: '6000.00',
      }),
    });
    await settle();

    const toast = toastService.toasts()[0];
    expect(normalizeSpaces(toast?.message ?? '')).toBe(
      'Caisse clôturée avec succès. Écart : 1 000 FCFA',
    );
    expect(toast?.type).toBe('success');
  });

  it('should open the expense modal from the header', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([]);
    await flushExpenses([]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Enregistrer une dépense')?.click();
    fixture.detectChanges();

    expect(dialog()).toBeTruthy();
    expect(element.textContent).toContain('Motif de la dépense');
    expect(element.textContent).toContain('Montant');
    expect(element.textContent).toContain('La dépense sera retirée du tiroir');
  });

  it('should refuse an expense without a reason', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([]);
    await flushExpenses([]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Enregistrer une dépense')?.click();
    fixture.detectChanges();

    const form = dialog()?.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    expect(element.textContent).toContain('Ce champ est obligatoire.');
    expect(element.textContent).toContain('La valeur doit être positive.');
    httpMock.expectNone(isCreateExpenseRequest);
  });

  it('should record an expense on the open cash session', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([]);
    await flushExpenses([]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Enregistrer une dépense')?.click();
    fixture.detectChanges();

    setField('#pos-expense-name', 'Transport');
    setField('#pos-expense-amount', '1500');

    const form = dialog()?.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const request = httpMock.expectOne(isCreateExpenseRequest);
    expect(request.request.body).toEqual({ name: 'Transport', amount: 1500 });

    request.flush({ data: buildExpense({ name: 'Transport', amount: '1500.00' }) });
    await settle();

    // La modale se referme et la depense est annoncee au vendeur.
    expect(dialog()).toBeNull();

    const toast = toastService.toasts()[0];
    expect(toast?.type).toBe('success');
    expect(normalizeSpaces(toast?.message ?? '')).toContain('Transport');
    expect(normalizeSpaces(toast?.message ?? '')).toContain('1 500 FCFA');

    // Le tiroir a change : la liste et le theorique sont recharges.
    expect(element.textContent).not.toContain('La dépense sera retirée du tiroir');
  });

  it('should keep the expense modal open when the expense is refused', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([]);
    await flushExpenses([]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Enregistrer une dépense')?.click();
    fixture.detectChanges();

    setField('#pos-expense-name', 'Transport');
    setField('#pos-expense-amount', '1500');

    const form = dialog()?.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    httpMock
      .expectOne(isCreateExpenseRequest)
      .flush(
        { message: 'Aucune session de caisse n’est ouverte.' },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();

    expect(dialog()).toBeTruthy();
    expect(element.textContent).toContain('Aucune session de caisse n’est ouverte.');
    expect(toastService.toasts()).toHaveLength(0);
  });

  it('should list the expenses of the cash session', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([]);
    await flushExpenses(
      [
        buildExpense({ id: 2, name: 'Fournitures', amount: '2500.00' }),
        buildExpense({ id: 1, name: 'Transport', amount: '1000.00' }),
      ],
      '3500.00',
    );

    const text = normalizeSpaces((fixture.nativeElement as HTMLElement).textContent ?? '');

    expect(text).toContain('Dépenses de la journée');
    expect(text).toContain('Fournitures');
    expect(text).toContain('Transport');
    expect(text).toContain('2 500 FCFA');
    expect(text).toContain('1 000 FCFA');
    expect(text).toContain('3 500 FCFA');
  });

  it('should show an empty state when the session has no expense', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([]);
    await flushExpenses([]);

    expect(fixture.nativeElement.textContent).toContain(
      'Aucune dépense enregistrée pour cette session.',
    );
  });

  it('should require a transaction reference for Wave and Orange Money', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    for (const method of ['Wave', 'Orange Money']) {
      buttonStartingWith(method)?.click();
      fixture.detectChanges();

      await validateSale();
      fixture.detectChanges();

      expect(element.textContent).toContain(
        'La référence de transaction est obligatoire pour Wave et Orange Money.',
      );
      httpMock.expectNone(isSalesRequest);

      buttonStartingWith('Espèces')?.click();
      fixture.detectChanges();
    }
  });

  it('should refuse a Wave or Orange Money sale without a positive amount', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    for (const method of ['Wave', 'Orange Money']) {
      for (const amount of ['0', '-10']) {
        buttonStartingWith(method)?.click();
        fixture.detectChanges();

        setField('#pos-received', amount);

        await validateSale();
        fixture.detectChanges();

        expect(element.textContent).toContain(
          'Le montant reçu doit être supérieur à zéro pour Wave et Orange Money.',
        );
        httpMock.expectNone(isSalesRequest);
      }
    }
  });

  it('should reset the payment reference when the cart is cleared', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    buttonStartingWith('Wave')?.click();
    fixture.detectChanges();

    setField('#pos-payment-reference', 'WAVE-ANCIENNE');

    expect((element.querySelector('#pos-payment-reference') as HTMLInputElement).value).toBe(
      'WAVE-ANCIENNE',
    );

    buttonStartingWith('Vider le panier')?.click();
    fixture.detectChanges();

    expect((element.querySelector('#pos-payment-reference') as HTMLInputElement).value).toBe('');

    buttonStartingWith('Caisse')?.click();
    fixture.detectChanges();

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    expect((element.querySelector('#pos-payment-reference') as HTMLInputElement).value).toBe('');
  });

  it('should send the reference and announce a pending manual payment', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    buttonStartingWith('Wave')?.click();
    fixture.detectChanges();

    setField('#pos-payment-reference', 'WAVE-999');

    await validateSale();
    fixture.detectChanges();

    expect(element.textContent).toContain('Sélectionnez un client');
    httpMock.expectNone(isSalesRequest);

    const select = element.querySelector('#pos-customer') as HTMLSelectElement;
    select.value = '3';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    await validateSale();
    fixture.detectChanges();

    const request = httpMock.expectOne(isSalesRequest);

    expect(request.request.body).toEqual({
      customer_id: 3,
      items: [{ product_id: 1, quantity: 1 }],
      payment: { method: 'wave', amount: 250, reference: 'WAVE-999' },
      idempotency_key: expect.any(String),
    });

    request.flush({
      data: buildSale({
        paid_amount: '0.00',
        pending_amount: '250.00',
        available_due: '0.00',
        balance_due: '250.00',
        total_amount: '250.00',
        payment_status: 'credit',
      }),
    });
    await settle();

    const dialogText = normalizeSpaces(dialog()?.textContent ?? '');

    expect(dialogText).toContain('Vente enregistrée');
    expect(dialogText).toContain('Paiement en attente de vérification');
    expect(dialogText).toContain('250');
    expect(toastService.toasts()[0]?.message).toContain('en attente de vérification');

    // La vente suivante repart avec une reference vierge.
    buttonStartingWith('Nouvelle vente')?.click();
    fixture.detectChanges();

    buttonStartingWith('Wave')?.click();
    fixture.detectChanges();

    expect((element.querySelector('#pos-payment-reference') as HTMLInputElement).value).toBe('');
  });

  it('should keep quantities and totals when a cart is held and resumed', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    buttonByLabel('Ajouter une unité de Boulon M8')?.click();
    fixture.detectChanges();

    expect(normalizeSpaces(element.textContent ?? '')).toContain('Total TTC 500 FCFA');

    buttonStartingWith('En attente')?.click();
    fixture.detectChanges();

    expect(normalizeSpaces(element.textContent ?? '')).toContain('Panier 1 · 2 art.');
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Total TTC 0 FCFA');

    buttonStartingWith('Panier 1')?.click();
    fixture.detectChanges();

    expect(normalizeSpaces(element.textContent ?? '')).toContain('Total TTC 500 FCFA');
    expect(
      (element.querySelector('input[aria-label="Quantité de Boulon M8"]') as HTMLInputElement).value,
    ).toBe('2');
  });

  it('should replace a broken product image with the initial placeholder', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct({ image_url: 'https://example.test/boulon.png' })]);

    const element = fixture.nativeElement as HTMLElement;
    const image = element.querySelector('img[alt="Boulon M8"]') as HTMLImageElement | null;

    expect(image).toBeTruthy();

    image?.dispatchEvent(new Event('error'));
    fixture.detectChanges();

    expect(element.querySelector('img[alt="Boulon M8"]')).toBeNull();
  });

  it('should retry product images after the catalogue is reloaded', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct({ image_url: '/storage/products/old.jpg' })]);

    const element = fixture.nativeElement as HTMLElement;
    const image = element.querySelector<HTMLImageElement>('img[alt="Boulon M8"]');

    image?.dispatchEvent(new Event('error'));
    fixture.detectChanges();

    expect(element.querySelector('img[alt="Boulon M8"]')).toBeNull();

    await refreshCatalogue([buildProduct({ image_url: '/storage/products/new.jpg' })]);

    expect(element.querySelector<HTMLImageElement>('img[alt="Boulon M8"]')?.getAttribute('src')).toContain(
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
    it(`should fit a ${format} photo in the cashier catalogue`, async () => {
      await flushSession(buildCashSession());
      await flushCatalogue([buildProduct({ image_url: imageUrl })]);

      const image = (fixture.nativeElement as HTMLElement).querySelector<HTMLImageElement>(
        'img[alt="Boulon M8"]',
      );

      expect(image?.getAttribute('src')).toBe(imageUrl);
      expect(image?.classList.contains('product-image')).toBe(true);
      expect(image?.getAttribute('loading')).toBe('lazy');
    });

    it(`should fit a ${format} photo in the cart modal`, async () => {
      await flushSession(buildCashSession());
      await flushCatalogue([buildProduct({ image_url: imageUrl })]);

      buttonStartingWith('Boulon M8')?.click();
      fixture.detectChanges();

      const cart = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
        '[role="dialog"][aria-label="Panier"]',
      );
      const image = cart?.querySelector<HTMLImageElement>('img[alt="Boulon M8"]');

      expect(image?.getAttribute('src')).toBe(imageUrl);
      expect(image?.classList.contains('product-image')).toBe(true);
    });
  }

  it('should show a neutral placeholder when the cashier photo is absent', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct({ image_url: null })]);

    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('img[alt="Boulon M8"]')).toBeNull();
    expect(element.querySelector('[title="Photo indisponible"]')).toBeTruthy();
    expect(element.textContent).toContain('Boulon M8');
  });

  it('should keep the cart usable after a photo fails to load', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct({ image_url: '/storage/products/broken.jpg' })]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    const cart = element.querySelector<HTMLElement>('[role="dialog"][aria-label="Panier"]');
    const image = cart?.querySelector<HTMLImageElement>('img[alt="Boulon M8"]');

    image?.dispatchEvent(new Event('error'));
    fixture.detectChanges();

    expect(cart?.querySelector('img[alt="Boulon M8"]')).toBeNull();
    expect(cart?.querySelector('[title="Photo indisponible"]')).toBeTruthy();
    expect(normalizeSpaces(cart?.textContent ?? '')).toContain('Total TTC 250 FCFA');
    expect(buttonByLabel('Ajouter une unité de Boulon M8')).toBeTruthy();
  });

  it('should warn and block the sale when a held product disappeared from the catalogue', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    buttonByLabel('Ajouter une unité de Boulon M8')?.click();
    fixture.detectChanges();

    buttonStartingWith('En attente')?.click();
    fixture.detectChanges();

    await refreshCatalogue([]);

    buttonStartingWith('Panier 1')?.click();
    fixture.detectChanges();

    expect(normalizeSpaces(toastService.toasts()[0]?.message ?? '')).toContain(
      '« Boulon M8 » n’est plus présent dans le catalogue et a été ignoré.',
    );
    expect(normalizeSpaces(element.textContent ?? '')).not.toContain('Boulon M8');
    expect(readStoredCarts().active).toHaveLength(0);
    expect(readStoredCarts().held).toHaveLength(0);

    const validate = buttonStartingWith('Valider la vente');

    expect(validate?.disabled).toBe(true);

    validate?.click();
    fixture.detectChanges();

    httpMock.expectNone(isSalesRequest);
  });

  it('should warn and block a restored cart when the stock dropped below the saved quantity', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct({ stock_quantity: 5 })]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    for (let index = 0; index < 4; index += 1) {
      buttonByLabel('Ajouter une unité de Boulon M8')?.click();
      fixture.detectChanges();
    }

    expect(normalizeSpaces(element.textContent ?? '')).toContain('Total TTC 1 250 FCFA');

    buttonStartingWith('En attente')?.click();
    fixture.detectChanges();

    await refreshCatalogue([buildProduct({ stock_quantity: 3 })]);

    buttonStartingWith('Panier 1')?.click();
    fixture.detectChanges();

    const shortage = 'Stock insuffisant pour « Boulon M8 » : 3 en stock, 5 demandé(s).';

    expect(normalizeSpaces(toastService.toasts()[0]?.message ?? '')).toContain(shortage);

    await validateSale();
    fixture.detectChanges();

    expect(normalizeSpaces(element.textContent ?? '')).toContain(shortage);
    httpMock.expectNone(isSalesRequest);

    const quantity = element.querySelector(
      'input[aria-label="Quantité de Boulon M8"]',
    ) as HTMLInputElement;

    quantity.value = '3';
    quantity.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(normalizeSpaces(element.textContent ?? '')).not.toContain(shortage);
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Total TTC 750 FCFA');

    await validateSale();
    fixture.detectChanges();

    const request = httpMock.expectOne(isSalesRequest);
    expect(request.request.body.items).toEqual([{ product_id: 1, quantity: 3 }]);
  });

  it('should keep the cart and allow a retry after the backend refuses for stock', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    for (let index = 0; index < 4; index += 1) {
      buttonByLabel('Ajouter une unité de Boulon M8')?.click();
      fixture.detectChanges();
    }

    await validateSale();
    fixture.detectChanges();

    const first = httpMock.expectOne(isSalesRequest);
    const key = first.request.body.idempotency_key as string;

    first.flush(
      { message: 'Stock insuffisant pour « Boulon M8 » : 3 disponible(s), 5 demandé(s).' },
      { status: 422, statusText: 'Unprocessable Entity' },
    );
    await settle();

    expect(normalizeSpaces((element.querySelector('[role="alert"]') as HTMLElement | null)?.textContent ?? '')).toContain(
      'Stock insuffisant pour « Boulon M8 » : 3 disponible(s), 5 demandé(s).',
    );
    expect(
      (element.querySelector('input[aria-label="Quantité de Boulon M8"]') as HTMLInputElement).value,
    ).toBe('5');
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Total TTC 1 250 FCFA');

    const quantity = element.querySelector(
      'input[aria-label="Quantité de Boulon M8"]',
    ) as HTMLInputElement;

    quantity.value = '3';
    quantity.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(element.querySelector('[role="alert"]')).toBeNull();

    await validateSale();
    fixture.detectChanges();

    const retry = httpMock.expectOne(isSalesRequest);
    expect(retry.request.body.items).toEqual([{ product_id: 1, quantity: 3 }]);
    expect(retry.request.body.idempotency_key).not.toBe(key);

    retry.flush({ data: buildSale() });
    await settle();
  });

  it('should warn and block the sale when a held product becomes inactive', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    buttonStartingWith('En attente')?.click();
    fixture.detectChanges();

    await refreshCatalogue([buildProduct({ is_active: false })]);

    buttonStartingWith('Panier 1')?.click();
    fixture.detectChanges();

    const inactive = '« Boulon M8 » n’est plus disponible à la vente.';

    expect(normalizeSpaces(toastService.toasts()[0]?.message ?? '')).toContain(inactive);
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Boulon M8');

    await validateSale();
    fixture.detectChanges();

    expect(normalizeSpaces(element.textContent ?? '')).toContain(inactive);
    httpMock.expectNone(isSalesRequest);
  });

  it('should not warn about a missing product when the catalogue page is partial', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    buttonStartingWith('En attente')?.click();
    fixture.detectChanges();

    const firstPage = Array.from({ length: 101 }, (_, index) =>
      buildProduct({ id: index + 2, sku: `AUTO-${index + 2}`, name: `Produit ${index + 2}` }),
    );

    await refreshCataloguePage(buildPaginatedProductsPage(firstPage, 2));

    buttonStartingWith('Panier 1')?.click();
    fixture.detectChanges();

    expect(
      toastService.toasts().some((toast) => toast.message.includes('plus présent dans le catalogue')),
    ).toBe(false);

    await validateSale();
    fixture.detectChanges();

    const request = httpMock.expectOne(isSalesRequest);
    expect(request.request.body.items).toEqual([{ product_id: 1, quantity: 1 }]);

    request.flush({ data: buildSale() });
    await settle();
  });

  it('should open the cart as a compact modal over the catalogue', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    element.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')?.click();
    await settle();

    const cartModal = element.querySelector<HTMLElement>('[role="dialog"][aria-label="Panier"]');
    const overlay = cartModal?.parentElement ?? null;
    const backdrop = element.querySelector<HTMLElement>('div.fixed.inset-0[aria-hidden="true"]');

    expect(cartModal).toBeTruthy();
    expect(cartModal?.getAttribute('aria-modal')).toBe('true');
    expect(cartModal?.textContent).toContain('Panier');
    expect(cartModal?.classList.contains('max-w-2xl')).toBe(true);
    expect(cartModal?.classList.contains('max-h-[90vh]')).toBe(true);
    expect(overlay?.classList.contains('fixed')).toBe(true);
    expect(overlay?.classList.contains('inset-0')).toBe(true);
    expect(overlay?.classList.contains('flex')).toBe(true);
    expect(overlay?.classList.contains('items-center')).toBe(true);
    expect(overlay?.classList.contains('justify-center')).toBe(true);
    expect(backdrop?.classList.contains('bg-black/70')).toBe(true);
    expect(backdrop?.classList.contains('backdrop-blur-sm')).toBe(true);
    expect(element.querySelector('input[type="search"]')).toBeTruthy();
    expect(element.querySelector('aside')).toBeNull();
    expect(document.activeElement).toBe(cartModal);
  });

  it('should close the cart modal from its button, the backdrop and Escape', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;
    const cartModal = () =>
      element.querySelector<HTMLElement>('[role="dialog"][aria-label="Panier"]');
    const open = async () => {
      element.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')?.click();
      await settle();
      expect(cartModal()).toBeTruthy();
    };

    await open();
    element.querySelector<HTMLButtonElement>('button[aria-label="Fermer le panier"]')?.click();
    fixture.detectChanges();
    expect(cartModal()).toBeNull();

    await open();
    element.querySelector<HTMLElement>('div.fixed.inset-0[aria-hidden="true"]')?.click();
    fixture.detectChanges();
    expect(cartModal()).toBeNull();

    await open();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(cartModal()).toBeNull();
  });

  it('should trap Tab in the cart modal and restore focus and scrolling on close', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    buttonStartingWith('Caisse')?.click();
    fixture.detectChanges();

    const trigger = element.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    const cartModal = () =>
      element.querySelector<HTMLElement>('[role="dialog"][aria-label="Panier"]');

    trigger?.focus();
    trigger?.click();
    await settle();

    const modal = cartModal();
    expect(modal).toBeTruthy();
    expect(document.activeElement).toBe(modal);
    expect(document.body.style.overflow).toBe('hidden');

    modal?.click();
    fixture.detectChanges();
    expect(cartModal()).toBeTruthy();

    const buttons = Array.from(modal?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? []);
    const first = buttons[0];
    const last = buttons[buttons.length - 1];

    expect(first?.getAttribute('aria-label')).toBe('Fermer le panier');
    expect(last?.textContent).toContain('Valider la vente');

    last?.focus();
    last?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(first);

    first?.focus();
    first?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    expect(document.activeElement).toBe(last);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(cartModal()).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).not.toBe('hidden');
  });

  it('should not close the cart modal with Escape while the sale modal is open', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    await validateSale();
    fixture.detectChanges();

    const request = httpMock.expectOne(isSalesRequest);
    request.flush({ data: buildSale() });
    await settle();

    expect(dialog()).toBeTruthy();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(element.querySelector('[role="dialog"][aria-label="Panier"]')).toBeTruthy();
  });

  it('should restore a saved cart with its quantities from local storage', async () => {
    await restartWithStoredCarts({
      version: 1,
      active: [persistedLine(buildProduct(), 2)],
      held: [],
    });

    expect(toastService.toasts()[0]?.type).toBe('info');
    expect(toastService.toasts()[0]?.message).toContain('Panier restauré depuis le stockage local.');

    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);
    openCartPanel();

    const element = fixture.nativeElement as HTMLElement;
    const quantity = element.querySelector<HTMLInputElement>(
      'input[aria-label="Quantité de Boulon M8"]',
    );

    expect(quantity?.value).toBe('2');
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Total TTC 500 FCFA');
    expect(readStoredCarts().active[0]?.quantity).toBe(2);
    expect(toastService.toasts().some((toast) => toast.type === 'error')).toBe(false);
  });

  it('should keep an overstocked saved quantity, warn and block the sale', async () => {
    await restartWithStoredCarts({
      version: 1,
      active: [persistedLine(buildProduct({ stock_quantity: 5 }), 5)],
      held: [],
    });

    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct({ stock_quantity: 3 })]);
    openCartPanel();

    const element = fixture.nativeElement as HTMLElement;
    const shortage = 'Stock insuffisant pour « Boulon M8 » : 3 en stock, 5 demandé(s).';

    expect(
      toastService.toasts().some((toast) => toast.type === 'error' && toast.message.includes(shortage)),
    ).toBe(true);
    expect(
      element.querySelector<HTMLInputElement>('input[aria-label="Quantité de Boulon M8"]')?.value,
    ).toBe('5');
    expect(readStoredCarts().active[0]?.quantity).toBe(5);

    await validateSale();
    fixture.detectChanges();

    expect(normalizeSpaces(element.textContent ?? '')).toContain(shortage);
    httpMock.expectNone(isSalesRequest);

    const quantity = element.querySelector<HTMLInputElement>(
      'input[aria-label="Quantité de Boulon M8"]',
    );

    if (quantity) {
      quantity.value = '3';
      quantity.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    }

    expect(readStoredCarts().active[0]?.quantity).toBe(3);

    await validateSale();
    fixture.detectChanges();

    const request = httpMock.expectOne(isSalesRequest);

    expect(request.request.body.items).toEqual([{ product_id: 1, quantity: 3 }]);
    request.flush({ data: buildSale() });
    await settle();
  });

  it('should ignore saved products that are no longer in the catalogue', async () => {
    await restartWithStoredCarts({
      version: 1,
      active: [persistedLine(buildProduct(), 2)],
      held: [[persistedLine(buildProduct({ id: 2, sku: 'VIS-OFF', name: 'Vis disparue' }), 1)]],
    });

    await flushSession(buildCashSession());
    await flushCatalogue([]);
    openCartPanel();

    const element = fixture.nativeElement as HTMLElement;

    expect(
      toastService.toasts().some(
        (toast) =>
          toast.type === 'error' &&
          toast.message.includes('« Boulon M8 » n’est plus présent dans le catalogue et a été ignoré.'),
      ),
    ).toBe(true);
    expect(
      toastService.toasts().some(
        (toast) =>
          toast.type === 'error' &&
          toast.message.includes('« Vis disparue » n’est plus présent dans le catalogue et a été ignoré.'),
      ),
    ).toBe(true);
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Panier vide');
    expect(readStoredCarts().active).toHaveLength(0);
    expect(readStoredCarts().held).toHaveLength(0);

    const validate = buttonStartingWith('Valider la vente');

    expect(validate?.disabled).toBe(true);

    validate?.click();
    fixture.detectChanges();

    httpMock.expectNone(isSalesRequest);
  });

  it('should ignore invalid saved cart data without crashing', async () => {
    await restartWithStoredCarts('{"version":1,"active":"not-an-array"}');

    expect(
      toastService.toasts().some(
        (toast) => toast.type === 'error' && toast.message.includes('illisible'),
      ),
    ).toBe(true);

    await flushSession(buildCashSession());
    await flushCatalogue([]);
    openCartPanel();

    const element = fixture.nativeElement as HTMLElement;

    expect(normalizeSpaces(element.textContent ?? '')).toContain('Panier vide');
    expect(readStoredCarts()).toEqual({ active: [], held: [] });

    await validateSale();
    fixture.detectChanges();

    httpMock.expectNone(isSalesRequest);
  });

  it('should keep an explicitly empty saved cart without warning', async () => {
    await restartWithStoredCarts({ version: 1, active: [], held: [] });

    expect(toastService.toasts()).toHaveLength(0);

    await flushSession(buildCashSession());
    await flushCatalogue([]);
    openCartPanel();

    const element = fixture.nativeElement as HTMLElement;

    expect(normalizeSpaces(element.textContent ?? '')).toContain('Panier vide');
    expect(readStoredCarts()).toEqual({ active: [], held: [] });
    expect(toastService.toasts().some((toast) => toast.type === 'error')).toBe(false);
  });

  it('should synchronize every cart mutation with local storage', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    openCartPanel();

    expect(readStoredCarts().active[0]?.quantity).toBe(1);

    buttonByLabel('Ajouter une unité de Boulon M8')?.click();
    fixture.detectChanges();

    expect(readStoredCarts().active[0]?.quantity).toBe(2);

    const quantity = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      'input[aria-label="Quantité de Boulon M8"]',
    );

    if (quantity) {
      quantity.value = '3';
      quantity.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    }

    expect(readStoredCarts().active[0]?.quantity).toBe(3);

    buttonStartingWith('En attente')?.click();
    fixture.detectChanges();

    expect(readStoredCarts().active).toHaveLength(0);
    expect(readStoredCarts().held[0]?.[0]?.quantity).toBe(3);

    buttonStartingWith('Panier 1')?.click();
    fixture.detectChanges();

    expect(readStoredCarts().active[0]?.quantity).toBe(3);
    expect(readStoredCarts().held).toHaveLength(0);

    buttonByLabel('Retirer Boulon M8 du panier')?.click();
    fixture.detectChanges();

    expect(readStoredCarts().active).toHaveLength(0);
  });

  it('should load more catalogue pages without duplicating products or losing the cart', async () => {
    await flushSession(buildCashSession());
    await flushCatalogueWithPage(
      buildCataloguePageAt([buildProduct({ id: 1 })], 1, 2, 101),
    );

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    openCartPanel();

    expect(normalizeSpaces(element.textContent ?? '')).toContain('Panier (1)');

    buttonStartingWith('Afficher plus de produits')?.click();
    fixture.detectChanges();
    await settle();

    const request = httpMock.expectOne(isProductsRequest);
    expect(request.request.params.get('page')).toBe('2');
    expect(request.request.params.get('per_page')).toBe('100');

    const secondPage = buildCataloguePageAt(
      [
        buildProduct({ id: 1 }),
        buildProduct({ id: 102, sku: 'VIS-M10', name: 'Vis M10' }),
      ],
      2,
      2,
      101,
    );
    catalogueProducts = secondPage.data;
    request.flush(secondPage);
    await settle();

    const productCards = Array.from(element.querySelectorAll('button')).filter(
      (button) =>
        !button.getAttribute('aria-label') && button.textContent?.includes('Boulon M8'),
    );

    expect(productCards).toHaveLength(1);
    expect(element.textContent).toContain('Vis M10');

    openCartPanel();
    await flushPriceChecks(secondPage.data);
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Panier (1)');
    expect(element.textContent).toContain('Vis M10');
  });

  it('should reset the catalogue search to page one after browsing further', async () => {
    await flushSession(buildCashSession());
    await flushCatalogueWithPage(
      buildCataloguePageAt([buildProduct({ id: 1 })], 1, 2, 101),
    );

    buttonStartingWith('Afficher plus de produits')?.click();
    fixture.detectChanges();
    await settle();

    const secondPage = buildCataloguePageAt(
      [buildProduct({ id: 102, sku: 'VIS-M10', name: 'Vis M10' })],
      2,
      2,
      101,
    );
    catalogueProducts = secondPage.data;
    httpMock.expectOne(isProductsRequest).flush(secondPage);
    await settle();

    await search('Vis M10');

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Vis M10');
    expect(element.textContent).not.toContain('Boulon M8');
  });

  it('should retry the catalogue after a network error', async () => {
    await flushSession(buildCashSession());
    await settle();

    httpMock
      .expectOne(isProductsRequest)
      .flush(
        { message: 'Erreur interne du serveur.' },
        { status: 500, statusText: 'Server Error' },
      );
    httpMock.expectOne(isCustomersRequest).flush(buildCustomersPage([]));
    await settle();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Erreur interne du serveur.');

    buttonStartingWith('Réessayer')?.click();
    fixture.detectChanges();
    await settle();

    httpMock.expectOne(isProductsRequest).flush(buildProductsPage([buildProduct()]));
    await settle();

    expect(element.textContent).toContain('Boulon M8');
  });

  it('should confirm a changed price before recording the sale without sending unit prices', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    openCartPanel();

    buttonStartingWith('Valider la vente')?.click();
    fixture.detectChanges();
    await settle();
    await flushPriceChecks([buildProduct({ sale_price: '300.00' })]);

    const element = fixture.nativeElement as HTMLElement;
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Le prix a changé');
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Nouveau total');
    httpMock.expectNone(isSalesRequest);

    buttonStartingWith('Confirmer le nouveau montant')?.click();
    fixture.detectChanges();
    await settle();
    await flushPriceChecks([buildProduct({ sale_price: '300.00' })]);

    const request = httpMock.expectOne(isSalesRequest);
    expect(request.request.body.items).toEqual([{ product_id: 1, quantity: 1 }]);
    expect(JSON.stringify(request.request.body)).not.toContain('unit_price');

    request.flush({ data: buildSale() });
    await settle();
  });

  it('should ask for a second confirmation when the price changes again', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    openCartPanel();

    buttonStartingWith('Valider la vente')?.click();
    fixture.detectChanges();
    await settle();
    await flushPriceChecks([buildProduct({ sale_price: '300.00' })]);

    buttonStartingWith('Confirmer le nouveau montant')?.click();
    fixture.detectChanges();
    await settle();
    await flushPriceChecks([buildProduct({ sale_price: '400.00' })]);

    const element = fixture.nativeElement as HTMLElement;
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Le prix a changé');
    expect(normalizeSpaces(element.textContent ?? '')).toContain('400');
    httpMock.expectNone(isSalesRequest);

    buttonStartingWith('Confirmer le nouveau montant')?.click();
    fixture.detectChanges();
    await settle();
    await flushPriceChecks([buildProduct({ sale_price: '400.00' })]);

    const request = httpMock.expectOne(isSalesRequest);
    expect(request.request.body.items).toEqual([{ product_id: 1, quantity: 1 }]);

    request.flush({ data: buildSale() });
    await settle();
  });

  it('should block the sale when the price check fails during confirmation', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    openCartPanel();

    buttonStartingWith('Valider la vente')?.click();
    fixture.detectChanges();
    await settle();
    await flushPriceChecks([buildProduct({ sale_price: '300.00' })]);

    buttonStartingWith('Confirmer le nouveau montant')?.click();
    fixture.detectChanges();
    await settle();

    httpMock.expectOne(isPriceCheckRequest).flush(
      { message: 'Erreur interne du serveur.' },
      { status: 500, statusText: 'Server Error' },
    );
    await settle();

    const element = fixture.nativeElement as HTMLElement;
    expect(normalizeSpaces(element.textContent ?? '')).toContain(
      'Impossible de vérifier le prix des produits',
    );
    httpMock.expectNone(isSalesRequest);
  });

  it('should cancel the sale without any debit when a changed price is refused', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    openCartPanel();

    buttonStartingWith('Valider la vente')?.click();
    fixture.detectChanges();
    await settle();
    await flushPriceChecks([buildProduct({ sale_price: '300.00' })]);

    buttonStartingWith('Annuler la vente')?.click();
    fixture.detectChanges();

    expect(dialog()).toBeNull();
    expect(
      toastService.toasts().some((toast) => toast.message.includes('aucun montant n’a été débité')),
    ).toBe(true);
    httpMock.expectNone(isSalesRequest);
  });

  it('should block the sale when the current price cannot be verified', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    openCartPanel();

    buttonStartingWith('Valider la vente')?.click();
    fixture.detectChanges();
    await settle();

    httpMock
      .expectOne(isPriceCheckRequest)
      .flush(
        { message: 'Erreur interne du serveur.' },
        { status: 500, statusText: 'Server Error' },
      );
    await settle();

    const element = fixture.nativeElement as HTMLElement;
    expect(normalizeSpaces(element.textContent ?? '')).toContain(
      'Impossible de vérifier le prix des produits',
    );
    httpMock.expectNone(isSalesRequest);
  });

  it('should let the backend compute the amount when the current price is unchanged', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    openCartPanel();

    await validateSale();

    const request = httpMock.expectOne(isSalesRequest);
    expect(request.request.body.items).toEqual([{ product_id: 1, quantity: 1 }]);
    expect(JSON.stringify(request.request.body)).not.toContain('unit_price');

    request.flush({ data: buildSale() });
    await settle();
  });

  it('should leave the cart untouched when the refreshed stock is unchanged', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    await flushPriceChecks();

    const element = fixture.nativeElement as HTMLElement;
    const quantity = element.querySelector(
      'input[aria-label="Quantité de Boulon M8"]',
    ) as HTMLInputElement;

    expect(quantity.value).toBe('1');
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Total TTC 250 FCFA');
    expect(
      toastService.toasts().some((toast) => toast.message.includes('Quantité ajustée')),
    ).toBe(false);
    httpMock.expectNone(isSalesRequest);
  });

  it('should keep the quantity when the refreshed stock is still sufficient', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    buttonByLabel('Ajouter une unité de Boulon M8')?.click();
    fixture.detectChanges();
    await flushPriceChecks([buildProduct({ stock_quantity: 5 })]);

    const element = fixture.nativeElement as HTMLElement;
    const quantity = element.querySelector(
      'input[aria-label="Quantité de Boulon M8"]',
    ) as HTMLInputElement;

    expect(quantity.value).toBe('2');
    expect(
      toastService.toasts().some((toast) => toast.message.includes('Quantité ajustée')),
    ).toBe(false);
  });

  it('should clamp the quantity when the refreshed stock became insufficient', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    for (let index = 0; index < 4; index += 1) {
      buttonByLabel('Ajouter une unité de Boulon M8')?.click();
      fixture.detectChanges();
    }
    await flushPriceChecks([buildProduct({ stock_quantity: 2 })]);

    const element = fixture.nativeElement as HTMLElement;
    const quantity = element.querySelector(
      'input[aria-label="Quantité de Boulon M8"]',
    ) as HTMLInputElement;

    expect(quantity.value).toBe('2');
    expect(
      toastService.toasts().some((toast) => toast.message.includes('Quantité ajustée')),
    ).toBe(true);
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Total TTC 500 FCFA');
  });

  it('should remove a line and warn when the refreshed stock is zero', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    await flushPriceChecks([buildProduct({ stock_quantity: 0 })]);

    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('input[aria-label="Quantité de Boulon M8"]')).toBeNull();
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Panier vide');
    expect(
      toastService
        .toasts()
        .some((toast) => toast.message.includes('en rupture de stock et a été retiré')),
    ).toBe(true);
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Panier (0)');
  });

  it('should keep the quantity but show the increased stock', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    await flushPriceChecks([buildProduct({ stock_quantity: 250 })]);

    const element = fixture.nativeElement as HTMLElement;
    const quantity = element.querySelector(
      'input[aria-label="Quantité de Boulon M8"]',
    ) as HTMLInputElement;

    expect(quantity.value).toBe('1');
    expect(normalizeSpaces(element.textContent ?? '')).toContain('250 en stock');
  });

  it('should let the seller refresh a stock changed by another terminal', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    await flushPriceChecks();

    buttonByLabel('Ajouter une unité de Boulon M8')?.click();
    fixture.detectChanges();
    buttonStartingWith('Actualiser le stock')?.click();
    fixture.detectChanges();
    await settle();
    await flushPriceChecks([buildProduct({ stock_quantity: 1 })]);

    const element = fixture.nativeElement as HTMLElement;
    const quantity = element.querySelector(
      'input[aria-label="Quantité de Boulon M8"]',
    ) as HTMLInputElement;

    expect(quantity.value).toBe('1');
    expect(
      toastService.toasts().some((toast) => toast.message.includes('Quantité ajustée')),
    ).toBe(true);
  });

  it('should preserve the cart and allow a retry when the stock refresh fails', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    httpMock
      .expectOne(isPriceCheckRequest)
      .flush(
        { message: 'Erreur interne du serveur.' },
        { status: 500, statusText: 'Server Error' },
      );
    await settle();

    const element = fixture.nativeElement as HTMLElement;

    expect(normalizeSpaces(element.textContent ?? '')).toContain(
      'Impossible d’actualiser le stock. Le panier est conservé.',
    );
    expect(
      (element.querySelector('input[aria-label="Quantité de Boulon M8"]') as HTMLInputElement).value,
    ).toBe('1');

    buttonStartingWith('Réessayer')?.click();
    fixture.detectChanges();
    await settle();
    await flushPriceChecks();

    expect(normalizeSpaces(element.textContent ?? '')).not.toContain(
      'Impossible d’actualiser le stock',
    );
    expect(normalizeSpaces(element.textContent ?? '')).toContain('Panier (1)');
  });

  it('should issue a single request when the seller clicks refresh twice', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    await flushPriceChecks();

    buttonStartingWith('Actualiser le stock')?.click();
    fixture.detectChanges();
    buttonStartingWith('Actualiser le stock')?.click();
    fixture.detectChanges();
    await settle();

    expect(httpMock.match(isPriceCheckRequest)).toHaveLength(1);

    await flushPriceChecks();

    expect(normalizeSpaces((fixture.nativeElement as HTMLElement).textContent ?? '')).toContain(
      'Panier (1)',
    );
  });

  it('should cancel a price review before any verification starts', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    openCartPanel();
    await startChangedPriceReview();

    expect(dialog()).not.toBeNull();
    expect(posInternals().activePriceAttempt()).not.toBeNull();
    httpMock.expectNone(isSalesRequest);

    buttonStartingWith('Annuler la vente')?.click();
    fixture.detectChanges();
    await settle();

    expect(dialog()).toBeNull();
    expect(posInternals().activePriceAttempt()).toBeNull();
    expect(posInternals().verifyingPrices()).toBe(false);
    expect(
      toastService.toasts().some((toast) => toast.message.includes('aucun montant n’a été débité')),
    ).toBe(true);
    httpMock.expectNone(isSalesRequest);
  });

  it('should cancel during a pending price check and ignore its late commit', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    openCartPanel();
    await startChangedPriceReview();

    const cartBeforeCancellation = posInternals().cart().map((line) => ({ ...line }));

    buttonStartingWith('Confirmer le nouveau montant')?.click();
    fixture.detectChanges();
    await settle();

    expect(posInternals().verifyingPrices()).toBe(true);
    expect(normalizeSpaces((fixture.nativeElement as HTMLElement).textContent ?? '')).toContain(
      'Vérification des prix en cours',
    );

    const cancelButton = buttonStartingWith('Annuler la vérification');
    expect(cancelButton?.disabled).toBe(false);

    const gate = deferred<void>();
    const completion = (async () => {
      await gate.promise;
      await flushPriceChecks([buildProduct({ sale_price: '300.00' })]);
    })();

    cancelButton?.click();
    fixture.detectChanges();
    await settle();

    expect(dialog()).toBeNull();
    expect(posInternals().saleRequestSent()).toBe(false);
    httpMock.expectNone(isSalesRequest);

    gate.resolve();
    await completion;

    expect(posInternals().activePriceAttempt()).toBeNull();
    expect(posInternals().cart()).toEqual(cartBeforeCancellation);
    httpMock.expectNone(isSalesRequest);
  });

  it('should discard a queued stock callback when the sale is cancelled', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    const component = posInternals();
    const cartBeforeCancellation = component.cart().map((line) => ({ ...line }));

    component.refreshCartStock(true);
    await settle();

    const stockRequests = httpMock.match(isPriceCheckRequest);
    expect(stockRequests).toHaveLength(1);

    component.verifyPrices(component.cart(), false, true);
    expect(component.pendingStockCallbacks).toHaveLength(1);

    const staleCallback = component.pendingStockCallbacks[0];
    const gate = deferred<void>();
    const completion = (async () => {
      await gate.promise;
      stockRequests[0].flush({ data: buildProduct() });
      await settle();
    })();

    component.onCancelPriceReview();
    fixture.detectChanges();
    await settle();

    expect(component.pendingStockCallbacks).toHaveLength(0);
    expect(component.activePriceAttempt()).toBeNull();

    gate.resolve();
    await completion;

    staleCallback.run([buildProduct({ sale_price: '250.00' })]);
    fixture.detectChanges();
    await settle();

    httpMock.expectNone(isSalesRequest);
    expect(component.cart()).toEqual(cartBeforeCancellation);
  });

  it('should not commit when cancellation happens immediately before callbacks are flushed', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    const component = posInternals();

    component.verifyPrices(component.cart(), false, true);
    expect(component.pendingStockCallbacks).toHaveLength(1);

    component.onCancelPriceReview();
    expect(component.pendingStockCallbacks).toHaveLength(0);

    await flushPriceChecks([buildProduct({ sale_price: '300.00' })]);

    expect(dialog()).toBeNull();
    expect(component.activePriceAttempt()).toBeNull();
    httpMock.expectNone(isSalesRequest);
  });

  it('should ignore a callback from the cancelled review after a new review starts', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    const component = posInternals();

    component.verifyPrices(component.cart(), false, true);
    const oldCallback = component.pendingStockCallbacks[0];

    component.onCancelPriceReview();
    await flushPriceChecks([buildProduct()]);

    component.verifyPrices(component.cart(), false, true);
    expect(component.pendingStockCallbacks).toHaveLength(1);
    expect(component.pendingStockCallbacks[0].attempt).not.toBe(oldCallback.attempt);

    oldCallback.run([buildProduct({ sale_price: '250.00' })]);
    httpMock.expectNone(isSalesRequest);

    await flushPriceChecks([buildProduct({ sale_price: '300.00' })]);

    expect(dialog()).not.toBeNull();
    expect(normalizeSpaces((fixture.nativeElement as HTMLElement).textContent ?? '')).toContain(
      'Le prix a changé',
    );
    httpMock.expectNone(isSalesRequest);
  });

  it('should preserve the cart, customer and payment choices after cancellation', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    const element = fixture.nativeElement as HTMLElement;

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    buttonByLabel('Ajouter une unité de Boulon M8')?.click();
    fixture.detectChanges();

    buttonStartingWith('Wave')?.click();
    fixture.detectChanges();
    setField('#pos-payment-reference', 'WAVE-CONSERVE');

    const customer = element.querySelector('#pos-customer') as HTMLSelectElement;
    customer.value = '3';
    customer.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    const component = posInternals();
    const cartBeforeCancellation = component.cart().map((line) => ({ ...line }));

    await startChangedPriceReview();
    buttonStartingWith('Annuler la vente')?.click();
    fixture.detectChanges();
    await settle();

    expect(component.cart()).toEqual(cartBeforeCancellation);
    expect(component.selectedCustomerId()).toBe(3);
    expect(component.paymentMethod()).toBe('wave');
    expect(component.paymentReference()).toBe('WAVE-CONSERVE');
    expect(component.receivedAmount()).toBe(500);
    expect((element.querySelector('#pos-customer') as HTMLSelectElement).value).toBe('3');
    expect(
      (element.querySelector('#pos-payment-reference') as HTMLInputElement).value,
    ).toBe('WAVE-CONSERVE');
    expect(
      (element.querySelector('input[aria-label="Quantité de Boulon M8"]') as HTMLInputElement)
        .value,
    ).toBe('2');
    httpMock.expectNone(isSalesRequest);
  });

  it('should record a normal confirmation only once after a double click', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    const validate = buttonStartingWith('Valider la vente');
    validate?.click();
    validate?.click();
    fixture.detectChanges();
    await settle();

    const priceChecks = httpMock.match(isPriceCheckRequest);
    expect(priceChecks).toHaveLength(1);

    for (const request of priceChecks) {
      request.flush({ data: buildProduct() });
    }

    await settle();

    const saleRequests = httpMock.match(isSalesRequest);
    expect(saleRequests).toHaveLength(1);
    saleRequests[0].flush({ data: buildSale() });
    await settle();

    httpMock.expectNone(isSalesRequest);
  });

  it('should keep a single sale when two stock callbacks race', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();

    const component = posInternals();

    component.verifyPrices(component.cart(), false, true);
    const oldCallback = component.pendingStockCallbacks[0];

    component.verifyPrices(component.cart(), false, true);
    expect(component.pendingStockCallbacks).toHaveLength(2);
    const currentCallback =
      component.pendingStockCallbacks[component.pendingStockCallbacks.length - 1];

    expect(currentCallback.attempt).not.toBe(oldCallback.attempt);

    const priceChecks = httpMock.match(isPriceCheckRequest);
    expect(priceChecks).toHaveLength(1);
    priceChecks[0].flush({ data: buildProduct() });
    await settle();

    const saleRequests = httpMock.match(isSalesRequest);
    expect(saleRequests).toHaveLength(1);
    expect(saleRequests[0].request.body).toEqual({
      customer_id: null,
      items: [{ product_id: 1, quantity: 1 }],
      payment: { method: 'cash', amount: 250 },
      idempotency_key: expect.any(String),
    });

    saleRequests[0].flush({ data: buildSale() });
    await settle();

    httpMock.expectNone(isSalesRequest);
  });

  it('should not claim cancellation once the sale POST has been sent', async () => {
    await flushSession(buildCashSession());
    await flushCatalogue([buildProduct()]);

    buttonStartingWith('Boulon M8')?.click();
    fixture.detectChanges();
    await validateSale();

    const component = posInternals();
    const element = fixture.nativeElement as HTMLElement;

    const saleRequests = httpMock.match(isSalesRequest);
    expect(component.saleRequestSent()).toBe(true);
    expect(saleRequests).toHaveLength(1);
    expect(normalizeSpaces(element.textContent ?? '').includes('Enregistrement…')).toBe(true);

    const toastsBeforeCancellation = toastService.toasts().length;

    component.onCancelPriceReview();
    fixture.detectChanges();

    const newToasts = toastService.toasts().slice(toastsBeforeCancellation);

    expect(newToasts.some((toast) => toast.message.includes('Vente annulée'))).toBe(false);
    expect(
      newToasts.some((toast) => toast.message.includes('déjà en cours d’enregistrement')),
    ).toBe(true);
    httpMock.expectNone(isSalesRequest);

    saleRequests[0].flush({ data: buildSale() });
    await settle();

    httpMock.expectNone(isSalesRequest);
    expect(
      toastService.toasts().some((toast) => toast.message.includes('enregistrée avec succès')),
    ).toBe(true);
  });
});
