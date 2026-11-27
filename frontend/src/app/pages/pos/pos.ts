import { DOCUMENT, DatePipe, DecimalPipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin } from 'rxjs';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { extractErrorMessage } from '../../core/http/api-error';
import { downloadBlob } from '../../core/http/download-file';
import {
  fcfaSubtotal,
  formatFcfaAmount,
  isFcfaPrice,
  toFcfaCataloguePrice,
  toFcfaPrice,
} from '../../core/money/fcfa';
import { ToastService } from '../../core/toast/toast-service';
import { CashService } from '../../services/cash-service';
import { CashSession } from '../../services/cash.model';
import { CustomerService } from '../../services/customer-service';
import { Customer, CustomersPage } from '../../services/customer.model';
import { ExpenseService } from '../../services/expense-service';
import { Expense, ExpensesPage } from '../../services/expense.model';
import { ProductService } from '../../services/product-service';
import { Product, ProductsPage } from '../../services/product.model';
import { SaleService } from '../../services/sale-service';
import { PaymentMethod, Sale, SalePayload } from '../../services/sale.model';

/**
 * Nombre maximum de produits demandes par page a l'API.
 *
 * Le backend plafonne `per_page` a 100 ; le catalogue est parcouru page par
 * page et les pages deja chargees sont conservees sans doublon.
 */
const PAGE_SIZE = 100;
const STOCK_REFRESH_INTERVAL_MS = 60_000;

export const POS_CART_STORAGE_KEY = 'quincaillerie.pos.carts.v1';

/** Ligne du panier : un produit et la quantite vendue. */
interface CartLine {
  /** Produit vendu. */
  readonly product: Product;
  /** Quantite vendue. */
  readonly quantity: number;
  /** Prix unitaire applique a la caisse, en FCFA. */
  readonly unitPrice: number;
}

type StockRefreshCallback = (products: Product[]) => void;

interface PriceReviewAttempt {
  readonly id: number;
}

interface PendingStockCallback {
  readonly attempt: PriceReviewAttempt;
  readonly run: StockRefreshCallback;
}

interface PersistedCartState {
  readonly version: 1;
  readonly active: CartLine[];
  readonly held: CartLine[][];
}

interface RestoredCarts {
  readonly active: CartLine[];
  readonly held: CartLine[][];
  readonly message: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isProduct(value: unknown): value is Product {
  if (!isRecord(value)) {
    return false;
  }

  const category = value['category'];
  const unit = value['unit'];
  const imageUrl = value['image_url'];

  return (
    typeof value['id'] === 'number' &&
    Number.isInteger(value['id']) &&
    value['id'] > 0 &&
    typeof value['sku'] === 'string' &&
    typeof value['name'] === 'string' &&
    value['name'].length > 0 &&
    isRecord(category) &&
    typeof category['name'] === 'string' &&
    isRecord(unit) &&
    typeof unit['name'] === 'string' &&
    typeof unit['symbol'] === 'string' &&
    toFcfaCataloguePrice(value['sale_price']) !== null &&
    typeof value['stock_quantity'] === 'number' &&
    Number.isFinite(value['stock_quantity']) &&
    typeof value['min_stock_alert'] === 'number' &&
    Number.isFinite(value['min_stock_alert']) &&
    typeof value['is_active'] === 'boolean' &&
    typeof value['is_low_stock'] === 'boolean' &&
    (imageUrl === null || imageUrl === undefined || typeof imageUrl === 'string')
  );
}

function isCartLine(value: unknown): value is CartLine {
  if (!isRecord(value)) {
    return false;
  }

  const quantity = value['quantity'];
  const unitPrice = value['unitPrice'];

  return (
    isProduct(value['product']) &&
    typeof quantity === 'number' &&
    Number.isInteger(quantity) &&
    quantity > 0 &&
    typeof unitPrice === 'number' &&
    isFcfaPrice(unitPrice)
  );
}

function readCartLines(value: unknown): CartLine[] | null {
  if (!Array.isArray(value)) {
    return null;
  }

  const lines: CartLine[] = [];

  for (const candidate of value) {
    if (!isCartLine(candidate)) {
      return null;
    }

    lines.push({
      product: candidate.product,
      quantity: candidate.quantity,
      unitPrice: candidate.unitPrice,
    });
  }

  return lines;
}

function parsePersistedCarts(raw: string | null): RestoredCarts {
  const invalid: RestoredCarts = {
    active: [],
    held: [],
    message: 'Panier sauvegardé illisible : il a été ignoré.',
  };

  if (raw === null) {
    return { active: [], held: [], message: null };
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (
      !isRecord(parsed) ||
      parsed['version'] !== 1 ||
      !Array.isArray(parsed['active']) ||
      !Array.isArray(parsed['held'])
    ) {
      return invalid;
    }

    const active = readCartLines(parsed['active']);

    if (active === null) {
      return invalid;
    }

    const held: CartLine[][] = [];

    for (const candidate of parsed['held']) {
      const lines = readCartLines(candidate);

      if (lines === null) {
        return invalid;
      }

      held.push(lines);
    }

    return { active, held, message: null };
  } catch {
    return invalid;
  }
}

/** Vente qui vient d'etre enregistree, avec la monnaie rendue. */
interface CompletedSale {
  /** Vente renvoyee par l'API. */
  readonly sale: Sale;
  /** Monnaie a rendre au client, en FCFA. */
  readonly change: number;
}

interface PriceChangeLine {
  readonly productId: number;
  readonly name: string;
  readonly quantity: number;
  readonly oldUnitPrice: number;
  readonly newUnitPrice: number;
}

interface PriceReview {
  readonly changes: PriceChangeLine[];
  readonly oldTotal: number;
  readonly newTotal: number;
}

/** Mode de paiement propose a la caisse. */
interface PaymentOption {
  /** Methode transmise a l'API. */
  readonly method: PaymentMethod;
  /** Libelle affiche. */
  readonly label: string;
}

/** Modes de paiement proposes, dans l'ordre d'affichage. */
const PAYMENT_OPTIONS: readonly PaymentOption[] = [
  { method: 'cash', label: 'Espèces' },
  { method: 'wave', label: 'Wave' },
  { method: 'orange_money', label: 'Orange Money' },
  { method: 'credit', label: 'Crédit' },
];

/** Minuscule sans accents, pour comparer des libelles ignores la casse. */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
}

/** Formate un montant en FCFA, comme le `DecimalPipe` de l'interface (`1.0-0`). */
function formatMoney(amount: number): string {
  return formatFcfaAmount(amount);
}

/**
 * Point de vente de la quincaillerie.
 *
 * L'ecran est organise autour d'une session de caisse : tant qu'aucune
 * session n'est ouverte, une modale bloquante demande le fond de caisse
 * initial. Une fois la caisse ouverte, l'ecran se partage entre le catalogue
 * (recherche par nom ou SKU) et le panier (lignes, client, reglement).
 */
@Component({
  selector: 'app-pos',
  imports: [DatePipe, DecimalPipe, ReactiveFormsModule],
  templateUrl: './pos.html',
  styleUrl: './pos.css',
})
export class Pos {
  private readonly cashService = inject(CashService);
  private readonly saleService = inject(SaleService);
  private readonly productService = inject(ProductService);
  private readonly customerService = inject(CustomerService);
  private readonly expenseService = inject(ExpenseService);
  private readonly toastService = inject(ToastService);
  private readonly formBuilder = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);

  /** Modes de paiement proposes. */
  protected readonly paymentOptions = PAYMENT_OPTIONS;

  /** Session de caisse ouverte par le vendeur, `null` si aucune. */
  protected readonly cashSession = signal<CashSession | null>(null);

  /** Vrai pendant la verification de la session de caisse. */
  protected readonly sessionChecking = signal(true);

  /** Message d'erreur quand la session de caisse ne peut pas etre verifiee. */
  protected readonly sessionError = signal<string | null>(null);

  /** Resume de la cloture affiche apres la fermeture de la caisse. */
  protected readonly closingSummary = signal<CashSession | null>(null);

  /** Terme de recherche saisi dans la barre de recherche. */
  protected readonly searchTerm = signal('');

  private readonly cataloguePage = signal(1);

  private readonly browsePages = signal<ProductsPage[]>([]);

  protected readonly browseProducts = computed<Product[]>(() => {
    const byId = new Map<number, Product>();
    const overrides = this.stockOverrides();

    for (const page of this.browsePages()) {
      for (const product of page.data) {
        byId.set(product.id, overrides.get(product.id) ?? product);
      }
    }

    return [...byId.values()];
  });

  protected readonly catalogueComplete = computed(() => {
    const pages = this.browsePages();

    if (pages.length === 0) {
      return false;
    }

    const last = pages[pages.length - 1];

    return last !== undefined && last.meta.current_page >= last.meta.last_page;
  });

  /**
   * Catalogue des produits.
   *
   * La requete n'est declenchee qu'une fois la caisse ouverte : inutile de
   * charger le catalogue tant que la vente est impossible.
   */
  protected readonly products = httpResource<ProductsPage>(() =>
    this.cashSession()
      ? this.productService.listRequest({
          search: this.searchTerm().trim() || undefined,
          per_page: PAGE_SIZE,
          page: this.cataloguePage(),
        })
      : undefined,
  );

  protected readonly hasMoreProducts = computed(
    () =>
      this.searchTerm().trim() === ''
      && this.cataloguePage() < (this.currentProductsPage()?.meta.last_page ?? 1),
  );

  /** Clients selectionnables pour une vente partielle ou a credit. */
  protected readonly customers = httpResource<CustomersPage>(() =>
      this.cashSession() ? this.customerService.listRequest({ per_page: PAGE_SIZE }) : undefined,
  );

  /**
   * Depenses de la session de caisse ouverte.
   *
   * L'encart n'a de sens qu'une fois la caisse ouverte : la requete suit donc
   * la session, comme le catalogue et les clients.
   */
  protected readonly expenses = httpResource<ExpensesPage>(() =>
    this.cashSession() ? this.expenseService.listRequest() : undefined,
  );

  /** Depenses affichees dans l'encart, de la plus recente a la plus ancienne. */
  protected readonly expenseRows = computed<Expense[]>(() => this.expenses.value()?.data ?? []);

  /** Total des depenses de la session, en FCFA. */
  protected readonly expensesTotal = computed(() => {
    const meta = this.expenses.value()?.meta;

    return meta ? Number(meta.total) : Number(this.cashSession()?.expenses_total ?? 0);
  });

  /** Vrai pendant le chargement des depenses. */
  protected readonly expensesLoading = computed(() => this.expenses.isLoading());

  /** Message d'erreur lisible quand les depenses ne peuvent pas etre chargees. */
  protected readonly expensesError = computed<string | null>(() => {
    const error = this.expenses.error();

    return error ? extractErrorMessage(error, 'Impossible de charger les dépenses.') : null;
  });

  /** Produits filtres par nom ou SKU, selon le terme de recherche. */
  protected readonly filteredProducts = computed<Product[]>(() => {
    const term = this.searchTerm().trim();
    const source = term === '' ? this.browseProducts() : (this.currentProductsPage()?.data ?? []);
    const available = source.filter((product) => product.is_active);

    if (term === '') {
      return available;
    }

    const normalized = normalize(term);

    return available.filter(
      (product) =>
        normalize(product.name).includes(normalized) || normalize(product.sku).includes(normalized),
    );
  });

  /** Message d'erreur lisible quand le catalogue ne peut pas etre charge. */
  protected readonly productsError = computed<string | null>(() => {
    const error = this.products.error();

    return error ? extractErrorMessage(error, 'Impossible de charger le catalogue.') : null;
  });

  /** Vrai quand le catalogue est en cours de chargement. */
  protected readonly productsLoading = computed(() => this.products.isLoading());

  /** Vrai quand une recherche est saisie mais ne renvoie aucun produit. */
  protected readonly isEmptySearch = computed(
    () => this.searchTerm().trim().length > 0 && this.filteredProducts().length === 0,
  );

  /** Vrai si le stock est faible (<= 5 pieces). */
  protected isLowStock(product: Product): boolean {
    return product.stock_quantity > 0 && product.stock_quantity <= 5;
  }

  /** URL des images qui ont echoue au chargement, pour afficher un placeholder. */
  protected readonly failedImages = signal<Set<string>>(new Set());

  /** Vrai si l'URL donnee a deja echoue au chargement. */
  protected hasFailedImage(imageUrl: string | null | undefined): boolean {
    return imageUrl !== null && imageUrl !== undefined && this.failedImages().has(imageUrl);
  }

  /** Marque une image comme echouee pour afficher un placeholder. */
  protected markImageFailed(imageUrl: string | null | undefined): void {
    if (imageUrl === null || imageUrl === undefined) {
      return;
    }

    this.failedImages.update((urls) => new Set(urls).add(imageUrl));
  }

  /** Lignes du panier. */
  protected readonly cart = signal<CartLine[]>([]);

  protected readonly verifyingPrices = signal(false);

  protected readonly stockRefreshing = signal(false);

  protected readonly stockRefreshError = signal<string | null>(null);

  protected readonly priceReview = signal<PriceReview | null>(null);

  private readonly reviewedLines = signal<CartLine[] | null>(null);

  private readonly stockOverrides = signal(new Map<number, Product>());

  private readonly lastRefreshedProducts = signal<Product[]>([]);

  private readonly lastStockRefreshAt = signal(0);

  private readonly pendingStockCallbacks: PendingStockCallback[] = [];

  private readonly activePriceAttempt = signal<PriceReviewAttempt | null>(null);

  private priceAttemptSequence = 0;

  private staleStockRefresh = false;

  /**
   * Cle d'idempotence de la tentative de vente en cours.
   *
   * Elle est conservee si la requete echoue (nouvel essai sans risque de
   * double vente) et effacee des que le panier ou le paiement change.
   */
  private readonly saleIdempotencyKey = signal<string | null>(null);

  /** Empreinte de la tentative associee a la cle d'idempotence courante. */
  private readonly saleAttemptFingerprint = signal<string | null>(null);

  protected readonly saleRequestSent = signal(false);

  private resetSaleAttempt(): void {
    this.saleIdempotencyKey.set(null);
    this.saleAttemptFingerprint.set(null);
  }

  private isPriceReviewActive(attempt: PriceReviewAttempt): boolean {
    return (
      this.activePriceAttempt() === attempt && !this.saleRequestSent() && !this.submitting()
    );
  }

  private clearPendingStockCallbacks(attempt?: PriceReviewAttempt): void {
    if (attempt === undefined) {
      this.pendingStockCallbacks.length = 0;

      return;
    }

    for (let index = this.pendingStockCallbacks.length - 1; index >= 0; index -= 1) {
      if (this.pendingStockCallbacks[index].attempt === attempt) {
        this.pendingStockCallbacks.splice(index, 1);
      }
    }
  }

  private invalidatePriceReview(): void {
    this.activePriceAttempt.set(null);
    this.priceReview.set(null);
    this.reviewedLines.set(null);
    this.verifyingPrices.set(false);
    this.clearPendingStockCallbacks();
    this.staleStockRefresh = this.staleStockRefresh || this.stockRefreshing();
  }

  /** Total du panier, en FCFA. */
  protected readonly cartTotal = computed(() =>
    this.cart().reduce((total, line) => total + this.lineTotal(line), 0),
  );

  protected lineTotal(line: CartLine): number {
    return fcfaSubtotal(line.unitPrice, line.quantity);
  }

  /** Nombre d'articles presents dans le panier. */
  protected readonly cartCount = computed(() =>
    this.cart().reduce((count, line) => count + line.quantity, 0),
  );

  /** Quantites par produit dans le panier (id -> quantite), derives du panier. */
  protected readonly cartQuantities = computed<Map<number, number>>(() => {
    const quantities = new Map<number, number>();

    for (const line of this.cart()) {
      quantities.set(line.product.id, line.quantity);
    }

    return quantities;
  });

  /**
   * Ecarts entre le panier restaure et le catalogue courant.
   *
   * Ce controle est complementaire au backend : il informe le vendeur et
   * evite d'envoyer une vente deja invalide. Le backend reste l'autorite
   * finale, notamment en cas de concurrence entre deux caisses.
   */
  protected readonly cartAlerts = computed<string[]>(() => {
    const products = this.browseProducts();

    if (products.length === 0) {
      return [];
    }

    const alerts: string[] = [];
    const completeCatalogue = this.catalogueComplete();

    for (const line of this.cart()) {
      const current = products.find((product) => product.id === line.product.id);

      if (!current) {
        if (completeCatalogue) {
          alerts.push(`« ${line.product.name} » n’est plus présent dans le catalogue.`);
        }

        continue;
      }

      if (!current.is_active) {
        alerts.push(`« ${line.product.name} » n’est plus disponible à la vente.`);
        continue;
      }

      if (line.quantity > current.stock_quantity) {
        alerts.push(
          `Stock insuffisant pour « ${line.product.name} » : ${current.stock_quantity} en stock, ${line.quantity} demandé(s).`,
        );
      }
    }

    return alerts;
  });

  /** Mode de paiement selectionne. */
  protected readonly paymentMethod = signal<PaymentMethod>('cash');

  /** Onglet de travail actuellement affiche. */
  protected readonly activeTab = signal<'caisse' | 'panier'>('caisse');

  /** Vrai lorsque l'onglet Panier a ete ouvert au moins une fois. */
  protected readonly cartTabOpen = signal(false);

  /** Paniers mis de cote (en attente). */
  protected readonly heldCarts = signal<CartLine[][]>([]);

  /** Compte le nombre d'articles dans un panier conserve. */
  protected heldCount(held: CartLine[]): number {
    return held.reduce((total, line) => total + line.quantity, 0);
  }

  private readPersistedCarts(): RestoredCarts {
    try {
      const storage = this.document.defaultView?.localStorage;

      if (!storage) {
        return { active: [], held: [], message: null };
      }

      const restored = parsePersistedCarts(storage.getItem(POS_CART_STORAGE_KEY));

      if (restored.message !== null) {
        storage.removeItem(POS_CART_STORAGE_KEY);
      }

      return restored;
    } catch {
      return {
        active: [],
        held: [],
        message: 'Panier sauvegardé illisible : il a été ignoré.',
      };
    }
  }

  private writePersistedCarts(active: CartLine[], held: CartLine[][]): void {
    try {
      const storage = this.document.defaultView?.localStorage;

      if (!storage) {
        return;
      }

      const state: PersistedCartState = { version: 1, active, held };

      storage.setItem(POS_CART_STORAGE_KEY, JSON.stringify(state));
    } catch {
      return;
    }
  }

  private currentProductsPage(): ProductsPage | undefined {
    if (!this.products.hasValue()) {
      return undefined;
    }

    const page = this.products.value();
    const overrides = this.stockOverrides();

    return {
      ...page,
      data: page.data.map((product) => overrides.get(product.id) ?? product),
    };
  }

  private currentProduct(id: number): Product | undefined {
    return (
      this.stockOverrides().get(id)
      ?? this.browseProducts().find((product) => product.id === id)
      ?? this.currentProductsPage()?.data.find((product) => product.id === id)
    );
  }

  private reconcileWithCatalogue(lines: CartLine[]): { lines: CartLine[]; messages: string[] } {
    const messages: string[] = [];
    const reconciled: CartLine[] = [];
    const completeCatalogue = this.catalogueComplete();
    const known = new Map<number, Product>();

    for (const product of this.browseProducts()) {
      known.set(product.id, product);
    }

    for (const product of this.currentProductsPage()?.data ?? []) {
      known.set(product.id, product);
    }

    for (const line of lines) {
      const current = known.get(line.product.id);

      if (!current) {
        if (completeCatalogue) {
          messages.push(
            `« ${line.product.name} » n’est plus présent dans le catalogue et a été ignoré.`,
          );
          continue;
        }

        reconciled.push({ ...line });
        continue;
      }

      if (!current.is_active) {
        messages.push(`« ${current.name} » n’est plus disponible à la vente.`);
      } else if (line.quantity > current.stock_quantity) {
        messages.push(
          `Stock insuffisant pour « ${current.name} » : ${current.stock_quantity} en stock, ${line.quantity} demandé(s).`,
        );
      }

      reconciled.push({ ...line, product: current });
    }

    return { lines: reconciled, messages };
  }

  /** Ouvre l'onglet Panier sans perdre le panier en cours. */
  protected openCartTab(): void {
    this.cartTabOpen.set(true);
    this.activeTab.set('panier');
    this.refreshCartStock(false);
  }

  /** Ferme l'onglet Panier tout en conservant son contenu. */
  protected closeCartTab(): void {
    const wasOpen = this.activeTab() === 'panier';

    this.cartTabOpen.set(false);
    if (wasOpen) {
      this.activeTab.set('caisse');
      this.cartTrigger()?.nativeElement.focus();
    }
  }

  /** Met le panier en attente et sauvegarde son contenu. */
  protected holdCart(): void {
    this.heldCarts.update((carts) => [
      ...carts,
      this.cart().map((line) => ({ ...line })),
    ]);
    this.cart.set([]);
    this.paymentReference.set('');
    this.saleError.set(null);
    this.resetSaleAttempt();
  }

  /** Restaure un panier mise de cote par index. */
  protected resumeCart(index: number): void {
    const held = this.heldCarts()[index];

    if (!held) {
      return;
    }

    const restored = this.reconcileWithCatalogue(held);

    this.cart.set(restored.lines);
    this.heldCarts.update((carts) => carts.slice(0, index).concat(carts.slice(index + 1)));
    this.saleError.set(null);
    this.resetSaleAttempt();

    for (const message of restored.messages) {
      this.toastService.error(message);
    }
  }

  /** Active un onglet de travail. */
  protected selectTab(tab: 'caisse' | 'panier'): void {
    this.activeTab.set(tab);

    if (tab === 'panier') {
      this.refreshCartStock(false);
    }
  }

  /** Reference de transaction saisie pour Wave ou Orange Money. */
  protected readonly paymentReference = signal('');

  /** Vrai quand le mode de paiement exige une reference de transaction. */
  protected readonly requiresPaymentReference = computed(() =>
    ['wave', 'orange_money'].includes(this.paymentMethod()),
  );

  /**
   * Montant recu par le client.
   *
   * La valeur suit le total du panier tant que le vendeur ne l'edit pas : la
   * monnaie a rendre est donc toujours coherente avec la vente en cours.
   */
  protected readonly receivedAmount = linkedSignal(() => this.cartTotal());

  /** Client selectionne pour la vente. */
  protected readonly selectedCustomerId = signal<number | null>(null);

  /** Mode de saisie rapide d'un nouveau client. */
  protected readonly newCustomerMode = signal(false);

  /** Nom du nouveau client en cours de saisie. */
  protected readonly newCustomerName = signal('');

  /** Telephone facultatif du nouveau client. */
  protected readonly newCustomerPhone = signal('');

  /** Vrai pendant la creation du nouveau client. */
  protected readonly newCustomerSubmitting = signal(false);

  /** Message d'erreur de la saisie rapide. */
  protected readonly newCustomerError = signal<string | null>(null);

  /** Client selectionne, ou `null` pour une vente sans client. */
  protected readonly selectedCustomer = computed<Customer | null>(() => {
    const id = this.selectedCustomerId();

    if (id === null) {
      return null;
    }

    return this.customers.value()?.data.find((customer) => customer.id === id) ?? null;
  });

  /** Montant regle au moment de la vente (0 pour une vente a credit). */
  protected readonly paidAmount = computed(() => {
    if (this.paymentMethod() === 'credit') {
      return 0;
    }

    return Math.min(this.receivedAmount(), this.cartTotal());
  });

  /** Monnaie a rendre au client, uniquement pour un paiement en especes. */
  protected readonly changeDue = computed(() => {
    if (this.paymentMethod() !== 'cash') {
      return 0;
    }

    return Math.max(0, this.receivedAmount() - this.cartTotal());
  });

  /** Reliquat de la vente, reporte sur la dette du client. */
  protected readonly dueAmount = computed(() => Math.max(0, this.cartTotal() - this.paidAmount()));

  /**
   * Vrai quand la vente exige un client.
   *
   * Un paiement Wave ou Orange Money reste en attente : meme s'il couvre le
   * total, la vente demeure a credit jusqu'a sa confirmation.
   */
  protected readonly requiresCustomer = computed(
    () => this.dueAmount() > 0 || (this.requiresPaymentReference() && this.paidAmount() > 0),
  );

  /** Vrai quand la modale bloquante d'ouverture doit etre affichee. */
  protected readonly needsOpening = computed(
    () =>
      !this.sessionChecking() &&
      this.sessionError() === null &&
      this.cashSession() === null &&
      this.closingSummary() === null,
  );

  /** Vrai pendant l'enregistrement de la vente. */
  protected readonly submitting = signal(false);

  /** Vente qui vient d'etre enregistree, affichee dans la modale de succes. */
  protected readonly completedSale = signal<CompletedSale | null>(null);

  /** Vrai pendant la generation de la facture de la vente terminee. */
  protected readonly invoiceSubmitting = signal(false);

  /** Message d'erreur global de la vente (reponse du serveur). */
  protected readonly saleError = signal<string | null>(null);

  /** Vrai pendant l'ouverture de la caisse. */
  protected readonly openingSubmitting = signal(false);

  /** Message d'erreur de la modale d'ouverture. */
  protected readonly openingError = signal<string | null>(null);

  /** Formulaire d'ouverture de la caisse (fond de caisse initial). */
  protected readonly openingForm = this.formBuilder.group({
    opening_balance: [0, [Validators.required, Validators.min(0)]],
  });

  /** Vrai quand la modale de cloture est ouverte. */
  protected readonly closingModalOpen = signal(false);

  /** Vrai pendant la cloture de la caisse. */
  protected readonly closingSubmitting = signal(false);

  /** Message d'erreur de la modale de cloture. */
  protected readonly closingError = signal<string | null>(null);

  /** Formulaire de cloture (montant compte dans le tiroir). */
  protected readonly closingForm = this.formBuilder.group({
    closing_balance: [0, [Validators.required, Validators.min(0)]],
  });

  /** Vrai quand la modale d'enregistrement d'une depense est ouverte. */
  protected readonly expenseModalOpen = signal(false);

  /** Vrai pendant l'enregistrement de la depense. */
  protected readonly expenseSubmitting = signal(false);

  /** Message d'erreur de la modale de depense. */
  protected readonly expenseError = signal<string | null>(null);

  /** Formulaire de depense (motif et montant paye depuis le tiroir). */
  protected readonly expenseForm = this.formBuilder.group({
    name: ['', [Validators.required, Validators.maxLength(255)]],
    amount: [0, [Validators.required, Validators.min(0.01)]],
  });

  /** Champ du fond de caisse, cible du focus a l'ouverture de la modale. */
  private readonly openingInput = viewChild<ElementRef<HTMLInputElement>>('openingInput');

  /** Champ du motif, cible du focus a l'ouverture de la modale de depense. */
  private readonly expenseInput = viewChild<ElementRef<HTMLInputElement>>('expenseInput');

  /** Modale du panier, cible du focus a chaque ouverture. */
  private readonly cartDialog = viewChild<ElementRef<HTMLElement>>('cartDialog');

  /** Bouton d'ouverture du panier, cible du focus apres fermeture. */
  private readonly cartTrigger = viewChild<ElementRef<HTMLButtonElement>>('cartTrigger');

  /** Valeur du defilement de la page avant l'ouverture de la modale. */
  private previousBodyOverflow: string | null = null;

  private restorationChecked = false;

  constructor() {
    const restored = this.readPersistedCarts();

    this.cart.set(restored.active);
    this.heldCarts.set(restored.held);

    if (restored.message !== null) {
      this.toastService.error(restored.message);
    } else if (restored.active.length > 0 || restored.held.length > 0) {
      this.toastService.info('Panier restauré depuis le stockage local.');
    }

    effect(() => {
      const active = this.cart();
      const held = this.heldCarts();

      this.writePersistedCarts(active, held);
    });

    effect(() => {
      this.cart();

      if (
        untracked(
          () =>
            this.activePriceAttempt() !== null || this.saleRequestSent() || this.submitting(),
        )
      ) {
        return;
      }

      this.priceReview.set(null);
      this.reviewedLines.set(null);
    });

    effect(() => {
      const page = this.currentProductsPage();
      const term = untracked(() => this.searchTerm().trim());

      if (!page || term !== '') {
        return;
      }

      this.browsePages.update((pages) => {
        if (pages.some((existing) => existing.meta.current_page === page.meta.current_page)) {
          return pages;
        }

        return [...pages, page].sort(
          (left, right) => left.meta.current_page - right.meta.current_page,
        );
      });
    });

    effect(() => {
      if (this.restorationChecked || !this.products.hasValue()) {
        return;
      }

      this.restorationChecked = true;
      const active = this.reconcileWithCatalogue(this.cart());
      const reconciledHeld = this.heldCarts().map((lines) =>
        this.reconcileWithCatalogue(lines),
      );
      const held = reconciledHeld.filter((cart) => cart.lines.length > 0);

      this.cart.set(active.lines);
      this.heldCarts.set(held.map((cart) => cart.lines));

      const messages = [
        ...active.messages,
        ...reconciledHeld.flatMap((cart) => cart.messages),
      ];

      for (const message of messages) {
        this.toastService.error(message);
      }
    });

    // Les echecs d'images sont oublies a chaque nouveau catalogue.
    effect(() => {
      if (this.products.hasValue()) {
        this.currentProductsPage();
        this.failedImages.set(new Set());
      }
    });

    // Le focus revient sur le fond de caisse a chaque ouverture de la modale.
    effect(() => {
      if (this.needsOpening()) {
        this.openingInput()?.nativeElement.focus();
      }
    });

    // Le focus revient sur le motif a chaque ouverture de la modale de depense.
    effect(() => {
      if (this.expenseModalOpen()) {
        this.expenseInput()?.nativeElement.focus();
      }
    });

    // Le focus revient sur la modale du panier a chaque ouverture.
    effect(() => {
      if (this.activeTab() === 'panier') {
        this.cartDialog()?.nativeElement.focus();
      }
    });

    // La page cesse de defiler tant que la modale du panier est ouverte.
    effect(() => {
      const open = this.activeTab() === 'panier';

      if (open && this.previousBodyOverflow === null) {
        this.previousBodyOverflow = this.document.body.style.overflow;
        this.document.body.style.overflow = 'hidden';
      } else if (!open && this.previousBodyOverflow !== null) {
        this.document.body.style.overflow = this.previousBodyOverflow;
        this.previousBodyOverflow = null;
      }
    });

    this.destroyRef.onDestroy(() => {
      if (this.previousBodyOverflow !== null) {
        this.document.body.style.overflow = this.previousBodyOverflow;
        this.previousBodyOverflow = null;
      }
    });

    // La session de caisse est verifiee a l'ouverture de l'ecran.
    this.loadSession();
  }

  /** Maintient le focus dans la modale du panier lors d'un Tab. */
  protected onCartKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') {
      return;
    }

    const dialog = this.cartDialog()?.nativeElement;
    if (!dialog) {
      return;
    }

    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      ),
    );

    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = this.document.activeElement;

    if (!dialog.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }

    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /** Ferme la modale du panier avec Echap, sauf si une autre modale est ouverte. */
  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (
      this.activeTab() === 'panier'
      && !this.completedSale()
      && !this.closingModalOpen()
      && !this.expenseModalOpen()
      && !this.needsOpening()
    ) {
      this.closeCartTab();
    }
  }

  /** Ouvre la saisie rapide d'un nouveau client. */
  protected startNewCustomer(): void {
    this.newCustomerMode.set(true);
    this.newCustomerName.set('');
    this.newCustomerPhone.set('');
    this.newCustomerError.set(null);
  }

  /** Annule la saisie rapide sans perdre le panier ni le paiement. */
  protected cancelNewCustomer(): void {
    this.newCustomerMode.set(false);
    this.newCustomerName.set('');
    this.newCustomerPhone.set('');
    this.newCustomerError.set(null);
  }

  /** Enregistre le nouveau client puis le selectionne. */
  protected saveNewCustomer(): void {
    const name = this.newCustomerName().trim();

    if (!name) {
      this.newCustomerError.set('Le nom du client est obligatoire.');
      return;
    }

    const existing = this.customers.value()?.data.find(
      (customer) => normalize(customer.name) === normalize(name),
    );

    if (existing) {
      this.selectedCustomerId.set(existing.id);
      this.resetSaleAttempt();
      this.cancelNewCustomer();
      this.toastService.info(`Le client « ${existing.name} » existe déjà et a été sélectionné.`);
      return;
    }

    this.newCustomerSubmitting.set(true);
    this.newCustomerError.set(null);

    this.customerService
      .createCustomer({
        name,
        phone: this.newCustomerPhone().trim() || null,
        email: null,
        address: null,
        credit_limit: 0,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (customer) => {
          this.customers.reload();
          this.selectedCustomerId.set(customer.id);
          this.resetSaleAttempt();
          this.newCustomerMode.set(false);
          this.newCustomerName.set('');
          this.newCustomerPhone.set('');
          this.newCustomerSubmitting.set(false);
          this.toastService.success(`Client « ${customer.name} » créé et sélectionné.`);
        },
        error: (error: unknown) => {
          this.newCustomerSubmitting.set(false);
          this.newCustomerError.set(extractErrorMessage(error, 'Impossible de créer le client.'));
        },
      });
  }

  /** Verifie la session de caisse du vendeur. */
  private loadSession(): void {
    this.sessionChecking.set(true);
    this.sessionError.set(null);

    this.cashService
      .getCurrentSession()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (session) => {
          this.cashSession.set(session);
          this.sessionChecking.set(false);
        },
        error: (error: unknown) => {
          this.sessionChecking.set(false);
          this.sessionError.set(
            extractErrorMessage(error, 'Impossible de vérifier la session de caisse.'),
          );
        },
      });
  }

  /** Met a jour le terme de recherche a chaque frappe. */
  protected onSearch(event: Event): void {
    this.searchTerm.set((event.target as HTMLInputElement).value);
    this.cataloguePage.set(1);
  }

  /** La touche Entree conserve le terme saisi : la recherche est deja active. */
  protected onSearchEnter(): void {
    this.searchTerm.set(this.searchTerm().trim());
  }

  /** Reinitialise le filtre de recherche. */
  protected clearSearch(): void {
    this.searchTerm.set('');
    this.reloadCatalogue();
  }

  /** Relance le chargement du catalogue depuis la premiere page. */
  protected reloadCatalogue(): void {
    this.cataloguePage.set(1);
    this.browsePages.set([]);
    this.products.reload();
  }

  protected loadMoreProducts(): void {
    if (!this.hasMoreProducts() || this.products.isLoading()) {
      return;
    }

    this.cataloguePage.update((page) => page + 1);
  }

  /**
   * Ajoute un produit au panier.
   *
   * La quantite ne peut pas depasser le stock disponible : la vente serait
   * refusee par le backend.
   */
  protected addToCart(product: Product): void {
    const salePrice = toFcfaCataloguePrice(product.sale_price);

    if (salePrice === null) {
      this.toastService.error(`Le prix de « ${product.name} » est invalide.`);

      return;
    }

    if (product.stock_quantity <= 0) {
      this.toastService.error(`« ${product.name} » est en rupture de stock.`);

      return;
    }

    const existing = this.cart().find((line) => line.product.id === product.id);

    if (existing) {
      this.increment(existing);

      return;
    }

    this.cart.update((lines) => [
      ...lines,
      { product, quantity: 1, unitPrice: Number(product.sale_price) },
    ]);
    this.resetSaleAttempt();
    this.openCartTab();
  }

  /** Augmente la quantite d'une ligne du panier. */
  protected increment(line: CartLine): void {
    const product = this.currentProduct(line.product.id) ?? line.product;

    if (line.quantity >= product.stock_quantity) {
      this.toastService.error(
        `Stock insuffisant pour « ${product.name} » (${product.stock_quantity} en stock).`,
      );

      return;
    }

    this.cart.update((lines) =>
      lines.map((item) =>
        item.product.id === line.product.id ? { ...item, quantity: item.quantity + 1 } : item,
      ),
    );
    this.resetSaleAttempt();
  }

  /** Diminue la quantite d'une ligne du panier. */
  protected decrement(line: CartLine): void {
    this.cart.update((lines) =>
      lines.flatMap((item) => {
        if (item.product.id !== line.product.id) {
          return [item];
        }

        return item.quantity > 1 ? [{ ...item, quantity: item.quantity - 1 }] : [];
      }),
    );
    this.resetSaleAttempt();
  }

  /** Retire une ligne du panier. */
  protected removeFromCart(line: CartLine): void {
    this.cart.update((lines) => lines.filter((item) => item.product.id !== line.product.id));
    this.resetSaleAttempt();
  }

  /** Vide le panier. */
  protected clearCart(): void {
    this.cart.set([]);
    this.paymentReference.set('');
    this.saleError.set(null);
    this.resetSaleAttempt();
  }

  /** Met a jour la quantite d'une ligne du panier. */
  protected onQuantityChange(line: CartLine, event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);

    if (Number.isNaN(value) || value < 1) {
      return;
    }

    const product = this.currentProduct(line.product.id) ?? line.product;
    const max = product.stock_quantity;
    const quantity = Math.min(value, max);

    if (value > max) {
      this.toastService.error(
        `Stock insuffisant pour « ${product.name} » (${max} en stock).`,
      );
    }

    this.cart.update((lines) =>
      lines.map((item) =>
        item.product.id === line.product.id ? { ...item, quantity } : item,
      ),
    );
    this.saleError.set(null);
  }

  /** Selectionne le mode de paiement. */
  protected onSelectPaymentMethod(method: PaymentMethod): void {
    this.paymentMethod.set(method);
    this.receivedAmount.set(method === 'credit' ? 0 : this.cartTotal());
    this.paymentReference.set('');
    this.resetSaleAttempt();
  }

  /** Selectionne le client de la vente. */
  protected onSelectCustomer(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;

    this.selectedCustomerId.set(value ? Number(value) : null);
    this.resetSaleAttempt();
  }

  /** Met a jour le montant recu. */
  protected onReceivedAmount(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);

    this.receivedAmount.set(Number.isFinite(value) ? value : 0);
    this.resetSaleAttempt();
  }

  /** Met a jour la reference de transaction. */
  protected onPaymentReference(event: Event): void {
    this.paymentReference.set((event.target as HTMLInputElement).value);
    this.resetSaleAttempt();
  }

  /**
   * Enregistre la vente.
   *
   * Les regles controlees ici sont celles du backend : une vente a credit,
   * partielle ou reglee par un paiement manuel en attente exige un client, et
   * le montant regle ne peut pas depasser le total.
   */
  protected onValidateSale(): void {
    if (
      this.saleRequestSent() ||
      this.submitting() ||
      this.verifyingPrices() ||
      this.priceReview() !== null
    ) {
      return;
    }

    const lines = this.cart();

    if (lines.length === 0) {
      this.saleError.set('Ajoutez au moins un produit au panier.');

      return;
    }

    const alerts = this.cartAlerts();
    if (alerts.length > 0) {
      this.saleError.set(alerts.join(' '));

      return;
    }

    if (this.requiresPaymentReference() && this.receivedAmount() <= 0) {
      this.saleError.set('Le montant reçu doit être supérieur à zéro pour Wave et Orange Money.');

      return;
    }

    const paid = this.paidAmount();
    const reference = this.paymentReference().trim();

    if (this.paymentMethod() !== 'credit'
      && paid > 0
      && this.requiresPaymentReference()
      && reference === '') {
      this.saleError.set(
        'La référence de transaction est obligatoire pour Wave et Orange Money.',
      );

      return;
    }

    const customerId = this.selectedCustomerId();

    if (this.requiresCustomer() && customerId === null) {
      this.saleError.set(
        'Sélectionnez un client pour une vente partielle, à crédit ou avec un paiement Wave/Orange Money en attente.',
      );

      return;
    }

    this.verifyPrices(lines, false, true);
  }

  protected onConfirmPriceReview(): void {
    if (
      this.saleRequestSent() ||
      this.submitting() ||
      this.verifyingPrices() ||
      this.priceReview() === null ||
      this.activePriceAttempt() === null
    ) {
      return;
    }

    this.verifyPrices(this.reviewedLines() ?? this.cart(), true, true);
  }

  protected onCancelPriceReview(): void {
    if (this.saleRequestSent() || this.submitting()) {
      this.toastService.info(
        'La vente est déjà en cours d’enregistrement : l’annulation n’est plus possible.',
      );

      return;
    }

    const hadReview =
      this.activePriceAttempt() !== null || this.priceReview() !== null || this.verifyingPrices();

    if (!hadReview) {
      return;
    }

    this.invalidatePriceReview();
    this.toastService.info('Vente annulée : aucun montant n’a été débité.');
  }

  private isStockStale(): boolean {
    return Date.now() - this.lastStockRefreshAt() > STOCK_REFRESH_INTERVAL_MS;
  }

  protected retryStockRefresh(): void {
    this.refreshCartStock(true);
  }

  private refreshCartStock(
    force: boolean,
    callback?: StockRefreshCallback,
    attempt?: PriceReviewAttempt,
  ): void {
    if (callback && attempt) {
      this.pendingStockCallbacks.push({ attempt, run: callback });
    }

    if (this.stockRefreshing()) {
      return;
    }

    if (!force && !this.isStockStale() && this.lastRefreshedProducts().length > 0) {
      const products = this.lastRefreshedProducts();
      this.applyStockRefresh(products, this.cart());
      this.flushStockCallbacks(products);

      return;
    }

    if (this.cart().length === 0) {
      this.flushStockCallbacks(this.lastRefreshedProducts());

      return;
    }

    this.stockRefreshing.set(true);
    this.stockRefreshError.set(null);

    const ids = [...new Set(this.cart().map((line) => line.product.id))];

    forkJoin(ids.map((id) => this.productService.getProduct(id)))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (products) => {
          this.stockRefreshing.set(false);

          if (this.staleStockRefresh) {
            this.staleStockRefresh = false;

            if (this.pendingStockCallbacks.length > 0) {
              this.refreshCartStock(true);
            }

            return;
          }

          this.applyStockRefresh(products, this.cart());
          this.flushStockCallbacks(products);
        },
        error: () => {
          this.stockRefreshing.set(false);

          if (this.staleStockRefresh) {
            this.staleStockRefresh = false;

            if (this.pendingStockCallbacks.length > 0) {
              this.refreshCartStock(true);
            }

            return;
          }

          this.lastStockRefreshAt.set(0);
          this.stockRefreshError.set('Impossible d’actualiser le stock. Le panier est conservé.');
          this.invalidatePriceReview();
          this.saleError.set(
            'Impossible de vérifier le prix des produits. La vente n’a pas été enregistrée.',
          );
        },
      });
  }

  private reconcileLinesWithProducts(
    products: Product[],
    baseline: CartLine[],
  ): { lines: CartLine[]; messages: string[]; changed: boolean } {
    const byId = new Map(products.map((product) => [product.id, product]));
    const messages: string[] = [];
    const lines: CartLine[] = [];
    let changed = false;

    for (const line of baseline) {
      const current = byId.get(line.product.id);

      if (!current) {
        lines.push({ ...line });
        continue;
      }

      if (current.stock_quantity <= 0) {
        changed = true;
        messages.push(
          `« ${current.name} » est en rupture de stock et a été retiré du panier.`,
        );
        continue;
      }

      let quantity = line.quantity;

      if (quantity > current.stock_quantity) {
        changed = true;
        messages.push(
          `Quantité ajustée pour « ${current.name} » : ${quantity} → ${current.stock_quantity} (stock disponible).`,
        );
        quantity = current.stock_quantity;
      }

      lines.push({ ...line, quantity });
    }

    return { lines, messages, changed };
  }

  private applyStockRefresh(products: Product[], baseline: CartLine[]): CartLine[] {
    const byId = new Map(products.map((product) => [product.id, product]));

    if (products.length > 0) {
      this.stockOverrides.update((current) => {
        const next = new Map(current);
        for (const product of products) {
          next.set(product.id, product);
        }

        return next;
      });
      this.browsePages.update((pages) =>
        pages.map((page) => ({
          ...page,
          data: page.data.map((product) => byId.get(product.id) ?? product),
        })),
      );
      this.lastRefreshedProducts.set(products);
      this.lastStockRefreshAt.set(Date.now());
      this.stockRefreshError.set(null);
    }

    const { lines, messages, changed } = this.reconcileLinesWithProducts(products, baseline);

    if (changed) {
      this.cart.set(lines);
      this.resetSaleAttempt();
    }

    for (const message of messages) {
      this.toastService.error(message);
    }

    return lines;
  }

  private flushStockCallbacks(products: Product[]): void {
    const pending = this.pendingStockCallbacks.splice(0);

    for (const entry of pending) {
      if (this.isPriceReviewActive(entry.attempt)) {
        entry.run(products);
      }
    }
  }

  private verifyPrices(baseline: CartLine[], confirmed: boolean, forceRefresh = false): void {
    if (baseline.length === 0) {
      this.invalidatePriceReview();
      this.saleError.set(
        'Impossible de vérifier le prix des produits. La vente n’a pas été enregistrée.',
      );

      return;
    }

    if (this.saleRequestSent() || this.submitting()) {
      return;
    }

    const attempt: PriceReviewAttempt = { id: ++this.priceAttemptSequence };

    this.activePriceAttempt.set(attempt);
    this.verifyingPrices.set(true);
    this.saleError.set(null);
    this.refreshCartStock(
      forceRefresh,
      (products) => {
        if (!this.isPriceReviewActive(attempt)) {
          return;
        }

        this.evaluatePrices(
          products,
          this.reconcileLinesWithProducts(products, baseline).lines,
          confirmed,
          attempt,
        );
      },
      attempt,
    );
  }

  private evaluatePrices(
    products: Product[],
    lines: CartLine[],
    confirmed: boolean,
    attempt: PriceReviewAttempt,
  ): void {
    if (!this.isPriceReviewActive(attempt)) {
      return;
    }

    this.verifyingPrices.set(false);
    const byId = new Map(products.map((product) => [product.id, product]));
    const changes: PriceChangeLine[] = [];
    const refreshed: CartLine[] = [];

    if (lines.length === 0) {
      this.invalidatePriceReview();
      this.saleError.set('Ajoutez au moins un produit au panier.');

      return;
    }

    for (const line of lines) {
      const current = byId.get(line.product.id);

      if (!current || !current.is_active || current.stock_quantity < line.quantity) {
        this.invalidatePriceReview();
        this.saleError.set(
          `Le produit « ${line.product.name} » ne peut plus être vérifié. La vente n’a pas été enregistrée.`,
        );

        return;
      }

      const newUnitPrice = toFcfaCataloguePrice(current.sale_price);

      if (newUnitPrice === null) {
        this.invalidatePriceReview();
        this.saleError.set(
          `Le prix de « ${line.product.name} » est invalide. La vente n’a pas été enregistrée.`,
        );

        return;
      }

      if (newUnitPrice !== line.unitPrice) {
        changes.push({
          productId: current.id,
          name: current.name,
          quantity: line.quantity,
          oldUnitPrice: line.unitPrice,
          newUnitPrice,
        });
      }

      refreshed.push({ ...line, product: current, unitPrice: newUnitPrice });
    }

    const oldTotal = lines.reduce((total, line) => total + this.lineTotal(line), 0);
    const newTotal = refreshed.reduce((total, line) => total + this.lineTotal(line), 0);

    if (changes.length === 0) {
      this.priceReview.set(null);
      this.reviewedLines.set(null);
      this.cart.set(refreshed);
      this.commitSale(refreshed, attempt);

      return;
    }

    this.reviewedLines.set(refreshed);
    this.priceReview.set({ changes, oldTotal, newTotal });
  }

  private commitSale(lines: CartLine[], attempt: PriceReviewAttempt): void {
    if (!this.isPriceReviewActive(attempt)) {
      return;
    }

    const paid = this.paidAmount();
    const reference = this.paymentReference().trim();
    const customerId = this.selectedCustomerId();
    const payload: SalePayload = {
      customer_id: customerId,
      items: lines.map((line) => ({ product_id: line.product.id, quantity: line.quantity })),
      idempotency_key: this.idempotencyKeyForAttempt(lines),
    };

    if (this.paymentMethod() !== 'credit' && paid > 0) {
      payload.payment = {
        method: this.paymentMethod(),
        amount: paid,
        reference: reference || undefined,
      };
    }

    if (!this.isPriceReviewActive(attempt)) {
      return;
    }

    this.saleRequestSent.set(true);
    this.submitting.set(true);
    this.saleError.set(null);

    this.saleService
      .createSale(payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (sale) => {
          const change = this.changeDue();

          this.saleRequestSent.set(false);
          this.submitting.set(false);
          this.invalidatePriceReview();
          this.cart.set([]);
          this.selectedCustomerId.set(null);
          this.paymentReference.set('');
          this.onSelectPaymentMethod('cash');
          this.saleError.set(null);
          this.resetSaleAttempt();

          const pending = Number(sale.pending_amount) > 0;

          this.toastService.success(
            pending
              ? `Vente ${sale.reference} enregistrée — paiement en attente de vérification.`
              : change > 0
                ? `Vente ${sale.reference} enregistrée — monnaie à rendre : ${formatMoney(change)}.`
                : `Vente ${sale.reference} enregistrée avec succès.`,
          );

          this.completedSale.set({ sale, change });
          this.reloadCatalogue();
          this.loadSession();
        },
        error: (error: unknown) => {
          this.saleRequestSent.set(false);
          this.submitting.set(false);
          this.invalidatePriceReview();
          this.saleError.set(extractErrorMessage(error, 'Impossible d’enregistrer la vente.'));
        },
      });
  }

  /**
   * Empreinte de la tentative : client, lignes et paiement réellement envoyés.
   *
   * Deux envois identiques réutilisent la même clé après une panne réseau ;
   * dès qu'un de ces éléments change, une nouvelle clé est générée.
   */
  private idempotencyFingerprint(lines: CartLine[]): string {
    const method = this.paymentMethod();
    const paid = this.paidAmount();
    const reference = this.paymentReference().trim();

    return JSON.stringify({
      customer_id: this.selectedCustomerId(),
      items: lines
        .map((line) => ({
          product_id: line.product.id,
          quantity: line.quantity,
          unit_price: line.unitPrice,
        }))
        .sort((left, right) => left.product_id - right.product_id),
      payment:
        method !== 'credit' && paid > 0
          ? { method, amount: paid, reference: reference || null }
          : null,
    });
  }

  /**
   * Cle de la tentative courante, creee au premier envoi et conservee en cas
   * d'echec pour qu'un nouvel essai identique ne cree pas une seconde vente.
   */
  private idempotencyKeyForAttempt(lines: CartLine[]): string {
    const fingerprint = this.idempotencyFingerprint(lines);
    const existing = this.saleIdempotencyKey();

    if (existing !== null && this.saleAttemptFingerprint() === fingerprint) {
      return existing;
    }

    const key =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    this.saleIdempotencyKey.set(key);
    this.saleAttemptFingerprint.set(fingerprint);

    return key;
  }

  /**
   * Telecharge la facture de la vente qui vient d'etre enregistree.
   *
   * Le PDF arrive sous forme de blob : un lien temporaire declenche le
   * telechargement, sans quitter l'ecran de caisse.
   */
  protected onDownloadInvoice(): void {
    const completed = this.completedSale();

    if (!completed || this.invoiceSubmitting()) {
      return;
    }

    this.invoiceSubmitting.set(true);

    this.saleService
      .downloadInvoice(completed.sale.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => {
          this.invoiceSubmitting.set(false);
          downloadBlob(blob, `facture-${completed.sale.reference}.pdf`);
        },
        error: (error: unknown) => {
          this.invoiceSubmitting.set(false);
          this.toastService.error(
            extractErrorMessage(error, 'Impossible de telecharger la facture.'),
          );
        },
      });
  }

  /** Ferme la confirmation et prepare la vente suivante. */
  protected onCloseCompletedSale(): void {
    this.completedSale.set(null);
  }

  /** Ouvre la caisse avec le fond de caisse saisi. */
  protected onOpenSession(): void {
    if (this.openingSubmitting()) {
      return;
    }

    if (this.openingForm.invalid) {
      this.openingForm.markAllAsTouched();

      return;
    }

    const openingBalance = Number(this.openingForm.getRawValue().opening_balance ?? 0);

    this.openingSubmitting.set(true);
    this.openingError.set(null);

    this.cashService
      .openSession(openingBalance)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (session) => {
          this.openingSubmitting.set(false);
          this.cashSession.set(session);
          this.toastService.success('Caisse ouverte. Vous pouvez enregistrer des ventes.');
        },
        error: (error: unknown) => {
          this.openingSubmitting.set(false);
          this.openingError.set(extractErrorMessage(error, 'Impossible d’ouvrir la caisse.'));
        },
      });
  }

  /** Ouvre la modale de cloture, initialisee sur le theorique du tiroir. */
  protected onOpenClosing(): void {
    if (this.closingSubmitting() || this.closingModalOpen()) {
      return;
    }

    const session = this.cashSession();

    this.closingForm.reset({ closing_balance: session ? Number(session.expected_cash) : 0 });
    this.closingError.set(null);
    this.closingModalOpen.set(true);
  }

  /** Ferme la modale de cloture sans cloturer la caisse. */
  protected onCancelClosing(): void {
    if (!this.closingSubmitting()) {
      this.closingModalOpen.set(false);
    }
  }

  /** Cloture la caisse avec le montant compte. */
  protected onCloseSession(): void {
    if (this.closingSubmitting()) {
      return;
    }

    if (this.closingForm.invalid) {
      this.closingForm.markAllAsTouched();

      return;
    }

    const closingBalance = Number(this.closingForm.getRawValue().closing_balance ?? 0);

    this.closingSubmitting.set(true);
    this.closingError.set(null);

    this.cashService
      .closeSession(closingBalance)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (session) => {
          this.closingSubmitting.set(false);
          this.closingModalOpen.set(false);
          this.cashSession.set(null);
          this.closingSummary.set(session);

          const difference = Number(session.difference ?? 0);
          const message = `Caisse clôturée avec succès. Écart : ${formatMoney(difference)} FCFA`;

          // Un ecart negatif signale un manque de cash : il est signale en
          // rouge, la session etant bien cloturee.
          if (difference < 0) {
            this.toastService.error(message);
          } else {
            this.toastService.success(message);
          }
        },
        error: (error: unknown) => {
          this.closingSubmitting.set(false);
          this.closingError.set(extractErrorMessage(error, 'Impossible de clôturer la caisse.'));
        },
      });
  }

  /** Ferme le resume de cloture : l'ecran redemande l'ouverture de la caisse. */
  protected onDismissClosingSummary(): void {
    this.closingSummary.set(null);
  }

  /** Ouvre la modale d'enregistrement d'une depense. */
  protected onOpenExpense(): void {
    this.expenseForm.reset({ name: '', amount: 0 });
    this.expenseError.set(null);
    this.expenseModalOpen.set(true);
  }

  /** Ferme la modale de depense sans enregistrer. */
  protected onCancelExpense(): void {
    if (!this.expenseSubmitting()) {
      this.expenseModalOpen.set(false);
    }
  }

  /**
   * Enregistre la depense sur la session de caisse ouverte.
   *
   * Le backend rattache la depense a la session courante : son montant est
   * retire du tiroir, donc le solde theorique de la session est recharge.
   */
  protected onSaveExpense(): void {
    if (this.expenseSubmitting()) {
      return;
    }

    if (this.expenseForm.invalid) {
      this.expenseForm.markAllAsTouched();

      return;
    }

    const { name, amount } = this.expenseForm.getRawValue();

    this.expenseSubmitting.set(true);
    this.expenseError.set(null);

    this.expenseService
      .createExpense({ name: (name ?? '').trim(), amount: Number(amount ?? 0) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (expense) => {
          this.expenseSubmitting.set(false);
          this.expenseModalOpen.set(false);

          this.toastService.success(
            `Dépense « ${expense.name} » enregistrée : ${formatMoney(Number(expense.amount))} FCFA.`,
          );

          // Le tiroir a change : l'encart et le theorique de caisse sont
          // rafraichis. `reload()` est necessaire car l'URL ne change pas.
          this.expenses.reload();
          this.loadSession();
        },
        error: (error: unknown) => {
          this.expenseSubmitting.set(false);
          this.expenseError.set(extractErrorMessage(error, 'Impossible d’enregistrer la dépense.'));
        },
      });
  }

  /**
   * Indique si l'ecart de caisse est un excedent.
   *
   * Un ecart positif signifie que le tiroir contient plus d'especes que le
   * solde theorique (fond de caisse + ventes en especes - depenses) ; un ecart
   * negatif signale un manque.
   *
   * @param session Session cloturee.
   */
  protected isSurplus(session: CashSession): boolean {
    return Number(session.difference ?? 0) >= 0;
  }

  /** Relance la verification de la session de caisse. */
  protected onRetrySession(): void {
    this.loadSession();
  }

  /**
   * Message d'erreur d'un champ, s'il est invalide et a ete touche.
   *
   * @param control Controle du formulaire a inspecter.
   */
  protected errorFor(control: AbstractControl): string | null {
    const errors = control.errors;

    if (!control.touched || !errors) {
      return null;
    }

    if (errors['required']) {
      return 'Ce champ est obligatoire.';
    }

    if (errors['min']) {
      return 'La valeur doit être positive.';
    }

    return 'Valeur invalide.';
  }
}
