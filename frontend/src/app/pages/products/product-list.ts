import { DecimalPipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { AuthService } from '../../core/auth/auth-service';
import { formatFcfaAmount, isFcfaPrice } from '../../core/money/fcfa';
import {
  extractApiErrorCode,
  extractApiFieldMessages,
  extractErrorMessage,
} from '../../core/http/api-error';
import { ToastService } from '../../core/toast/toast-service';
import { ProductService } from '../../services/product-service';
import { Product, ProductDraft, ProductsPage } from '../../services/product.model';
import { ReferenceService } from '../../services/reference-service';
import { CategoryList, UnitList } from '../../services/reference.model';

/**
 * Taille de page utilisee par l'administration.
 *
 * Le catalogue est parcouru page par page : aucune hypothèse n'est faite sur
 * le nombre total de produits, et la limite backend de 100 reste intacte.
 */
const PAGE_SIZE = 20;

/** Refuse toute valeur décimale : le prix de vente est un entier en FCFA. */
function fcfaIntegerValidator(control: AbstractControl): ValidationErrors | null {
  const value = control.value;

  if (value === null || value === '') {
    return null;
  }

  return isFcfaPrice(value) ? null : { fcfaInteger: true };
}

/**
 * Catalogue des produits.
 *
 * Les produits sont charges via `ProductService`, page par page. La recherche
 * et les filtres sont envoyes au backend pour atteindre les produits des pages
 * suivantes.
 */
@Component({
  selector: 'app-product-list',
  imports: [DecimalPipe, ReactiveFormsModule],
  templateUrl: './product-list.html',
  styleUrl: './product-list.css',
})
export class ProductList {
  private readonly productService = inject(ProductService);
  private readonly referenceService = inject(ReferenceService);
  private readonly toastService = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly formBuilder = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);

  /** Terme de recherche saisi dans la barre de recherche. */
  protected readonly searchTerm = signal('');

  protected readonly page = signal(1);

  protected readonly categoryFilter = signal<number | null>(null);

  protected readonly unitFilter = signal<number | null>(null);

  protected readonly lowStockFilter = signal(false);

  /**
   * Vrai si l'utilisateur peut consulter les prix d'achat.
   *
   * Les prix d'achat sont reserves aux administrateurs et aux gerants : un
   * employe ne doit pas connaitre le cout de la marchandise.
   */
  protected readonly canSeePurchasePrice = computed(() => this.auth.hasRole('Admin', 'Gérant'));

  /**
   * Vrai si l'utilisateur peut gerer le catalogue.
   *
   * La creation et la modification des produits sont reservees aux
   * responsables, car le formulaire contient le prix d'achat.
   */
  protected readonly canManage = computed(() => this.auth.hasRole('Admin', 'Gérant'));

  /** Catalogue de la page courante, demande au backend avec recherche et pagination. */
  protected readonly products = httpResource<ProductsPage>(() =>
    this.productService.listRequest({
      search: this.searchTerm().trim() || undefined,
      category_id: this.categoryFilter() ?? undefined,
      unit_id: this.unitFilter() ?? undefined,
      low_stock: this.lowStockFilter() || undefined,
      per_page: PAGE_SIZE,
      page: this.page(),
    }),
  );

  protected readonly currentPage = computed(() => {
    const page = this.products.hasValue() ? this.products.value() : undefined;

    return page?.meta.current_page ?? this.page();
  });

  protected readonly lastPage = computed(() => {
    const page = this.products.hasValue() ? this.products.value() : undefined;

    return page?.meta.last_page ?? 1;
  });

  protected readonly pageNumbers = computed<number[]>(() =>
    Array.from({ length: this.lastPage() }, (_, index) => index + 1),
  );

  /** Produits de la page courante, deja filtres par le backend. */
  protected readonly filteredProducts = computed<Product[]>(() => {
    const page = this.products.hasValue() ? this.products.value() : undefined;

    return page?.data ?? [];
  });

  /** Message d'erreur lisible quand le catalogue ne peut pas etre charge. */
  protected readonly errorMessage = computed<string | null>(() => {
    const error = this.products.error();

    return error ? extractErrorMessage(error, 'Impossible de charger le catalogue.') : null;
  });

  protected readonly resultCount = computed(() => this.filteredProducts().length);

  /** Nombre de produits corresponds a la recherche, toutes pages confondues. */
  protected readonly totalCount = computed(() => {
    const page = this.products.hasValue() ? this.products.value() : undefined;

    return page?.meta.total ?? 0;
  });

  protected readonly hasActiveFilters = computed(
    () =>
      this.searchTerm().trim().length > 0
      || this.categoryFilter() !== null
      || this.unitFilter() !== null
      || this.lowStockFilter(),
  );

  /** Vrai quand des filtres sont actifs mais ne renvoient aucun produit. */
  protected readonly isEmptySearch = computed(
    () => this.hasActiveFilters() && this.filteredProducts().length === 0,
  );

  /** Vrai quand la modale de creation ou de modification est ouverte. */
  protected readonly isModalOpen = signal(false);

  /** Produit en cours de modification, `null` en creation. */
  protected readonly editingProduct = signal<Product | null>(null);

  /** Vrai quand la modale edite un produit existant. */
  protected readonly isEditing = computed(() => this.editingProduct() !== null);

  /** Photo selectionnee pour le nouveau produit. */
  protected readonly productImage = signal<File | null>(null);

  /** Vrai quand la photo actuelle doit etre retiree lors de la modification. */
  protected readonly removeImage = signal(false);

  /** Apercu local de la photo selectionnee. */
  protected readonly productImagePreview = signal<string | null>(null);

  protected readonly previewFailed = signal(false);

  protected readonly imageError = signal<string | null>(null);

  /** URL des photos du catalogue qui ont echoue au chargement. */
  protected readonly failedProductImages = signal<Set<string>>(new Set());

  /** Vrai pendant l'enregistrement du produit. */
  protected readonly submitting = signal(false);

  /** Message d'erreur global du formulaire (reponse du serveur). */
  protected readonly formError = signal<string | null>(null);

  /** Produit dont la suppression est en attente de confirmation. */
  protected readonly productToDelete = signal<Product | null>(null);

  /** Vrai pendant la suppression du produit. */
  protected readonly deleting = signal(false);

  /** Message d'erreur de la confirmation de suppression. */
  protected readonly deleteError = signal<string | null>(null);

  /** Produit dont la désactivation est proposée après un refus d'historique. */
  protected readonly deactivationCandidate = signal<Product | null>(null);

  /** Vrai pendant la vérification et la désactivation du produit. */
  protected readonly deactivating = signal(false);

  /** Message d'erreur de la proposition de désactivation. */
  protected readonly deactivationError = signal<string | null>(null);

  /** Élément ayant ouvert la confirmation, pour lui rendre le focus. */
  private readonly deleteTrigger = signal<HTMLElement | null>(null);

  /**
   * Formulaire de creation d'un produit.
   *
   * Les listes de reference (categories, unites) servent aux filtres du
   * catalogue et au formulaire de creation.
   */
  protected readonly form = this.formBuilder.group({
    name: ['', [Validators.required, Validators.maxLength(255)]],
    sku: ['', [Validators.required, Validators.maxLength(255)]],
    category_id: [null as number | null, Validators.required],
    unit_id: [null as number | null, Validators.required],
    purchase_price: [null as number | null, [Validators.required, Validators.min(0)]],
    sale_price: [
      null as number | null,
      [Validators.required, Validators.min(1), fcfaIntegerValidator],
    ],
    stock_quantity: [0, [Validators.required, Validators.min(0)]],
    min_stock_alert: [0, [Validators.required, Validators.min(0)]],
    is_active: [true],
  });

  /** Categories disponibles dans les filtres et le formulaire. */
  protected readonly categories = httpResource<CategoryList>(() =>
    this.referenceService.categoriesRequest(),
  );

  /** Unites de mesure disponibles dans les filtres et le formulaire. */
  protected readonly units = httpResource<UnitList>(() => this.referenceService.unitsRequest());

  /** Options de la liste des categories. */
  protected readonly categoryOptions = computed(() => this.categories.value()?.data ?? []);

  /** Options de la liste des unites de mesure. */
  protected readonly unitOptions = computed(() => this.units.value()?.data ?? []);

  /** Vrai quand les listes de reference sont en cours de chargement. */
  protected readonly referenceLoading = computed(
    () => this.categories.isLoading() || this.units.isLoading(),
  );

  /** Message d'erreur quand les listes de reference ne peuvent pas etre chargees. */
  protected readonly referenceError = computed<string | null>(() => {
    const error = this.categories.error() ?? this.units.error();

    return error
      ? extractErrorMessage(error, 'Impossible de charger les listes de reference.')
      : null;
  });

  /** Champ nom, cible du focus a l'ouverture de la modale. */
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');

  private readonly imageInput = viewChild<ElementRef<HTMLInputElement>>('imageInput');

  private previewGeneration = 0;

  /** Confirmation de suppression, cible du focus a son ouverture. */
  private readonly deleteDialog = viewChild<ElementRef<HTMLElement>>('deleteDialog');

  /** Proposition de désactivation, cible du focus et du piege de tabulation. */
  private readonly deactivationDialog = viewChild<ElementRef<HTMLElement>>('deactivationDialog');

  /** Bouton de désactivation, premiére cible accessible de la fenêtre. */
  private readonly deactivationButton = viewChild<ElementRef<HTMLButtonElement>>('deactivationButton');

  constructor() {
    // Les echecs de photos sont oublies a chaque nouveau catalogue.
    effect(() => {
      if (this.products.hasValue()) {
        this.products.value();
        this.failedProductImages.set(new Set());
      }
    });

    // Le focus revient sur le premier champ a chaque ouverture de la modale.
    effect(() => {
      if (this.isModalOpen()) {
        this.nameInput()?.nativeElement.focus();
      }
    });

    // Le focus entre dans la confirmation de suppression des son ouverture.
    effect(() => {
      if (this.productToDelete()) {
        this.deleteDialog()?.nativeElement.focus();
      }
    });

    // Le focus arrive directement sur l'action de désactivation proposee.
    effect(() => {
      if (this.deactivationCandidate()) {
        this.deactivationButton()?.nativeElement.focus();
      }
    });
  }

  /** Met a jour le terme de recherche a chaque frappe. */
  protected onSearch(event: Event): void {
    this.searchTerm.set((event.target as HTMLInputElement).value);
    this.page.set(1);
  }

  /** Reinitialise le filtre de recherche. */
  protected clearSearch(): void {
    this.searchTerm.set('');
    this.page.set(1);
  }

  protected onCategoryFilter(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.categoryFilter.set(value ? Number(value) : null);
    this.page.set(1);
  }

  protected onUnitFilter(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.unitFilter.set(value ? Number(value) : null);
    this.page.set(1);
  }

  protected onLowStockFilter(event: Event): void {
    this.lowStockFilter.set((event.target as HTMLInputElement).checked);
    this.page.set(1);
  }

  protected resetFilters(): void {
    this.searchTerm.set('');
    this.categoryFilter.set(null);
    this.unitFilter.set(null);
    this.lowStockFilter.set(false);
    this.page.set(1);
  }

  /** Relance le chargement du catalogue. */
  protected reload(): void {
    this.products.reload();
  }

  protected goToPage(page: number): void {
    if (!Number.isInteger(page) || page < 1 || page > this.lastPage()) {
      return;
    }

    this.page.set(page);
  }

  protected previousPage(): void {
    this.goToPage(this.currentPage() - 1);
  }

  protected nextPage(): void {
    this.goToPage(this.currentPage() + 1);
  }

  /** Ouvre la modale et reinitialise le formulaire. */
  protected onCreateProduct(): void {
    if (!this.canManage()) {
      return;
    }

    this.editingProduct.set(null);
    this.form.reset({
      name: '',
      sku: '',
      category_id: null,
      unit_id: null,
      purchase_price: null,
      sale_price: null,
      stock_quantity: 0,
      min_stock_alert: 0,
      is_active: true,
    });
    this.formError.set(null);
    this.clearImageSelection();
    this.isModalOpen.set(true);
  }

  protected onEditProduct(product: Product): void {
    if (!this.canManage() || this.submitting() || this.deleting()) {
      return;
    }

    this.editingProduct.set(product);
    this.form.reset({
      name: product.name,
      sku: product.sku,
      category_id: product.category.id,
      unit_id: product.unit.id,
      purchase_price: Number(product.purchase_price ?? 0),
      sale_price: Number(product.sale_price),
      stock_quantity: product.stock_quantity,
      min_stock_alert: product.min_stock_alert,
      is_active: product.is_active,
    });
    this.formError.set(null);
    this.clearImageSelection();
    this.isModalOpen.set(true);
  }

  /** Ferme la modale de creation ou de modification. */
  protected closeModal(): void {
    if (this.submitting()) {
      return;
    }

    this.isModalOpen.set(false);
    this.editingProduct.set(null);
    this.formError.set(null);
    this.clearImageSelection();
  }

  /** Bloque la fermeture clavier pendant l'enregistrement. */
  protected onModalKeydown(event: Event): void {
    const keyboardEvent = event as KeyboardEvent;

    if (keyboardEvent.key === 'Escape' && this.submitting()) {
      keyboardEvent.preventDefault();
      keyboardEvent.stopPropagation();
    }
  }

  protected onDeleteProduct(product: Product, event?: Event): void {
    if (
      !this.canManage() ||
      this.isModalOpen() ||
      this.submitting() ||
      this.deleting() ||
      this.deactivating()
    ) {
      return;
    }

    const trigger = event?.currentTarget;

    this.deleteTrigger.set(trigger instanceof HTMLElement ? trigger : null);
    this.productToDelete.set(product);
    this.deleteError.set(null);
  }

  private resetDeleteDialog(): void {
    this.productToDelete.set(null);
    this.deleting.set(false);
    this.deleteError.set(null);
  }

  private restoreDeleteTrigger(): void {
    this.deleteTrigger()?.focus();
    this.deleteTrigger.set(null);
  }

  protected cancelDelete(): void {
    if (this.deleting()) {
      return;
    }

    this.resetDeleteDialog();
    this.restoreDeleteTrigger();
  }

  protected onConfirmDelete(): void {
    const product = this.productToDelete();

    if (!product || !this.canManage() || this.deleting()) {
      return;
    }

    this.deleting.set(true);
    this.deleteError.set(null);

    this.productService
      .deleteProduct(product.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.resetDeleteDialog();
          this.restoreDeleteTrigger();
          this.toastService.success(`Produit « ${product.name} » supprimé avec succès.`);
          this.products.reload();
        },
        error: (error: unknown) => {
          this.deleting.set(false);

          if (extractApiErrorCode(error) === 'product_has_history') {
            this.resetDeleteDialog();
            this.deactivationCandidate.set(product);
            this.deactivationError.set(null);

            return;
          }

          const message = extractErrorMessage(error, 'Impossible de supprimer ce produit.');

          this.deleteError.set(message);
          this.toastService.error(message);
        },
      });
  }

  private resetDeactivationDialog(): void {
    this.deactivationCandidate.set(null);
    this.deactivating.set(false);
    this.deactivationError.set(null);
  }

  protected cancelDeactivation(): void {
    if (this.deactivating()) {
      return;
    }

    this.resetDeactivationDialog();
    this.restoreDeleteTrigger();
  }

  protected onDeactivationKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') {
      return;
    }

    const dialog = this.deactivationDialog()?.nativeElement;

    if (!dialog) {
      return;
    }

    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'),
    );

    if (!focusable.length) {
      event.preventDefault();
      dialog.focus();

      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;

    if (event.shiftKey && (active === first || !dialog.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  protected onConfirmDeactivation(): void {
    const candidate = this.deactivationCandidate();

    if (!candidate || !this.canManage() || this.deactivating() || this.deleting()) {
      return;
    }

    this.deactivating.set(true);
    this.deactivationError.set(null);

    this.productService
      .getProduct(candidate.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (current) => {
          if (!current.is_active) {
            this.deactivating.set(false);
            this.resetDeactivationDialog();
            this.restoreDeleteTrigger();
            this.toastService.info(`Produit « ${current.name} » est déjà inactif.`);
            this.products.reload();

            return;
          }

          this.productService
            .updateProduct(current.id, { is_active: false })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
              next: (updated) => {
                this.deactivating.set(false);

                if (updated.id !== current.id || updated.is_active !== false) {
                  const message = 'Le serveur n’a pas confirmé la désactivation du produit.';
                  this.deactivationError.set(message);
                  this.toastService.error(message);

                  return;
                }

                this.resetDeactivationDialog();
                this.restoreDeleteTrigger();
                this.toastService.success(`Produit « ${updated.name} » désactivé avec succès.`);
                this.products.reload();
              },
              error: (error: unknown) => {
                this.deactivating.set(false);
                const message = extractErrorMessage(error, 'Impossible de désactiver ce produit.');
                this.deactivationError.set(message);
                this.toastService.error(message);
              },
            });
        },
        error: (error: unknown) => {
          this.deactivating.set(false);
          const message = extractErrorMessage(error, 'Impossible de vérifier ce produit.');
          this.deactivationError.set(message);
          this.toastService.error(message);
          this.products.reload();
        },
      });
  }

  /** Ferme la modale quand la touche Echap est pressee. */
  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (this.submitting()) {
      return;
    }

    if (this.deactivationCandidate()) {
      this.cancelDeactivation();

      return;
    }

    if (this.productToDelete()) {
      this.cancelDelete();

      return;
    }

    if (this.isModalOpen()) {
      this.closeModal();
    }
  }

  /** Formate un prix de vente FCFA ; une valeur décimale est signalée. */
  protected formatSalePrice(value: unknown): string {
    return formatFcfaAmount(value);
  }

  /**
   * Message d'erreur d'un champ, s'il est invalide et a ete touche.
   *
   * @param control Controle du formulaire a inspecter.
   */
  protected errorFor(control: AbstractControl): string | null {
    if (!control.touched || !control.errors) {
      return null;
    }

    if (control.errors['required']) {
      return 'Ce champ est obligatoire.';
    }

    if (control.errors['min']) {
      const minimum = Number(control.errors['min']['min']);

      return Number.isFinite(minimum) && minimum > 0
        ? 'La valeur doit être supérieure à zéro.'
        : 'La valeur doit être positive ou nulle.';
    }

    if (control.errors['fcfaInteger']) {
      return 'Le prix de vente doit être un nombre entier de FCFA.';
    }

    if (control.errors['maxlength']) {
      return 'Ce champ est trop long.';
    }

    return 'Valeur invalide.';
  }

  /** Vrai si l'URL donnee a deja echoue au chargement. */
  protected hasFailedImage(imageUrl: string | null | undefined): boolean {
    return imageUrl !== null && imageUrl !== undefined && this.failedProductImages().has(imageUrl);
  }

  /** Marque une photo du catalogue comme inaccessible. */
  protected markProductImageFailed(imageUrl: string | null | undefined): void {
    if (imageUrl === null || imageUrl === undefined) {
      return;
    }

    this.failedProductImages.update((urls) => new Set(urls).add(imageUrl));
  }

  protected markPreviewFailed(): void {
    this.previewFailed.set(true);
  }

  private clearImageSelection(): void {
    this.previewGeneration += 1;
    this.productImage.set(null);
    this.removeImage.set(false);
    this.productImagePreview.set(this.editingProduct()?.image_url ?? null);
    this.previewFailed.set(false);
    this.imageError.set(null);

    const input = this.imageInput()?.nativeElement;

    if (input) {
      input.value = '';
    }
  }

  /** Selectionne une photo et affiche son apercu. */
  protected onImageSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;

    if (!file) {
      this.clearImageSelection();
      return;
    }

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      this.clearImageSelection();
      this.imageError.set('La photo doit être au format JPEG, PNG ou WebP.');
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      this.clearImageSelection();
      this.imageError.set('La photo ne peut pas dépasser 2 Mo.');
      return;
    }

    this.previewGeneration += 1;
    const generation = this.previewGeneration;

    this.productImage.set(file);
    this.removeImage.set(false);
    this.previewFailed.set(false);
    this.imageError.set(null);
    input.value = '';

    const reader = new FileReader();

    reader.onload = () => {
      if (generation !== this.previewGeneration) {
        return;
      }

      const preview = typeof reader.result === 'string' ? reader.result : null;
      this.productImagePreview.set(preview);
      this.previewFailed.set(preview === null);

      if (preview === null) {
        this.imageError.set('Impossible de lire la photo sélectionnée.');
      }
    };

    reader.onerror = () => {
      if (generation !== this.previewGeneration) {
        return;
      }

      this.previewFailed.set(true);
      this.imageError.set('Impossible de lire la photo sélectionnée.');
    };

    try {
      reader.readAsDataURL(file);
    } catch {
      if (generation === this.previewGeneration) {
        this.previewFailed.set(true);
        this.imageError.set('Impossible de lire la photo sélectionnée.');
      }
    }
  }

  /** Retire la photo selectionnee ou la photo actuelle du produit. */
  protected removeSelectedImage(): void {
    const existingUrl = this.editingProduct()?.image_url ?? null;

    if (this.productImage() !== null) {
      this.clearImageSelection();
      return;
    }

    if (existingUrl !== null) {
      this.removeImage.update((remove) => !remove);
      this.productImagePreview.set(this.removeImage() ? null : existingUrl);
      this.previewFailed.set(false);
    }
  }

  /**
   * Enregistre le produit saisi dans le formulaire.
   *
   * Le formulaire est d'abord valide cote client ; en cas d'echec, le message
   * renvoye par l'API est affiche dans la modale.
   */
  protected onSubmit(): void {
    if (this.submitting()) {
      return;
    }

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.formError.set('Veuillez corriger les champs en surbrillance.');

      return;
    }

    const value = this.form.getRawValue();
    const draft: ProductDraft = {
      name: (value.name ?? '').trim(),
      sku: (value.sku ?? '').trim(),
      category_id: Number(value.category_id),
      unit_id: Number(value.unit_id),
      purchase_price: Number(value.purchase_price),
      sale_price: Number(value.sale_price),
      stock_quantity: Number(value.stock_quantity),
      min_stock_alert: Number(value.min_stock_alert),
      is_active: value.is_active ?? true,
      image: this.productImage(),
    };
    const editing = this.editingProduct();

    this.submitting.set(true);
    this.formError.set(null);
    this.imageError.set(null);

    const request = editing
      ? this.productService.updateProduct(editing.id, { ...draft, remove_image: this.removeImage() })
      : this.productService.createProduct(draft);

    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (product) => {
        const wasEditing = editing !== null;

        this.submitting.set(false);
        this.closeModal();
        this.toastService.success(
          wasEditing
            ? `Produit « ${product.name} » modifié avec succès.`
            : `Produit « ${product.name} » créé avec succès.`,
        );
        this.products.reload();
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        const imageMessages = extractApiFieldMessages(error, 'image');
        const fallback = editing
          ? 'Impossible de modifier le produit.'
          : 'Impossible de créer le produit.';
        const message = extractErrorMessage(error, fallback);

        if (imageMessages.length > 0 || /photo|image/i.test(message)) {
          this.clearImageSelection();
          this.imageError.set(imageMessages[0] ?? message);

          return;
        }

        this.formError.set(message);
      },
    });
  }
}
