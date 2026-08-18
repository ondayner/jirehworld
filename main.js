// ==========================================
// 1. CONFIGURACIÓN E INICIALIZACIÓN DE SUPABASE
// ==========================================
window.supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const supabaseClient = window.supabaseClient;

let currentMode = 'register'; 
let currentUser = null;
let currentUserRole = 'client'; 
let cart = [];
let adminProductsCache = []; 
let categoriesCache = [];

// HELPER AUXILIAR PARA FORMATO DE CATEGORÍA (ARRAY O STRING)
function formatCategoryValue(val) {
    if (Array.isArray(val)) return val[0] || 'sin-categoria';
    return val || 'sin-categoria';
}

// ==========================================
// REALTIME: SUSCRIPCIÓN A CAMBIOS EN TIEMPO REAL
// ==========================================
function setupRealtimeSubscriptions() {
    supabaseClient
        .channel('realtime-db-changes')
        .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'products' },
            () => {
                if (typeof fetchProductsFromSupabase === 'function') fetchProductsFromSupabase();
                if (typeof loadProductsForDeductSelect === 'function') loadProductsForDeductSelect();
            }
        )
        .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'product_sizes' },
            () => {
                if (typeof fetchProductsFromSupabase === 'function') fetchProductsFromSupabase();
                if (typeof loadProductsForDeductSelect === 'function') loadProductsForDeductSelect();
            }
        )
        .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'categories' },
            () => {
                if (typeof fetchCategoriesFromSupabase === 'function') fetchCategoriesFromSupabase();
                if (typeof loadCategoriesAdminList === 'function') loadCategoriesAdminList();
                if (typeof renderCategoriesInAdminPanel === 'function') renderCategoriesInAdminPanel();
            }
        )
        .subscribe();
}

// ==========================================
// 2. CONTROL DE ALERTAS, NOTIFICACIONES Y MODALES (UI)
// ==========================================

function showNotification(message, type = 'success') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const isSuccess = type === 'success';
    const borderStyle = isSuccess ? 'border-success/40' : 'border-danger/40';
    const iconColor = isSuccess ? 'text-success' : 'text-danger';
    const iconName = isSuccess ? 'check-circle' : 'alert-circle';

    const toast = document.createElement('div');
    toast.className = `pointer-events-auto flex items-center gap-3 px-4 py-3 bg-card border ${borderStyle} rounded-xl shadow-xl transition-all duration-300 transform translate-y-4 opacity-0 text-xs font-medium text-main`;

    toast.innerHTML = `
        <i data-lucide="${iconName}" class="w-5 h-5 ${iconColor} flex-shrink-0"></i>
        <span class="flex-1 leading-snug">${message}</span>
        <button onclick="this.parentElement.remove()" class="text-muted hover:text-main transition-colors ml-1">
            <i data-lucide="x" class="w-4 h-4"></i>
        </button>
    `;

    container.appendChild(toast);
    if (window.lucide) window.lucide.createIcons();

    requestAnimationFrame(() => {
        toast.classList.remove('translate-y-4', 'opacity-0');
    });

    setTimeout(() => {
        toast.classList.add('opacity-0', 'translate-y-2');
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

// ==========================================
// CONTROL DE MODAL DE CONFIRMACIÓN PERSONALIZADO PARA TALLAS
// ==========================================
let sizeToDeleteData = { id: null, name: '' };

window.handleDeleteSize = function(id, name) {
    sizeToDeleteData = { id, name };
    const nameText = document.getElementById('deleteSizeNameText');
    const modal = document.getElementById('deleteSizeConfirmModal');
    
    if (nameText) nameText.textContent = name;
    if (modal) {
        modal.classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    }
};

window.closeDeleteSizeConfirmModal = function() {
    const modal = document.getElementById('deleteSizeConfirmModal');
    if (modal) modal.classList.add('hidden');
    sizeToDeleteData = { id: null, name: '' };
};

window.executeFullSizeDeletion = async function() {
    const { id, name } = sizeToDeleteData;
    if (!id) return;

    const btn = document.getElementById('btnConfirmDeleteSize');
    const originalHTML = btn ? btn.innerHTML : '';

    try {
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Eliminando...`;
            if (window.lucide) lucide.createIcons();
        }

        const { error } = await supabaseClient
            .from('sizes')
            .delete()
            .eq('id', id);

        if (error) throw error;

        showNotification(`Talla "${name}" eliminada con éxito.`, "success");
        closeDeleteSizeConfirmModal();

        if (typeof loadSizesAdminList === 'function') {
            await loadSizesAdminList();
        }

    } catch (err) {
        console.error("Error al borrar talla:", err);
        showNotification(err.message || "No se pudo eliminar la talla.", "danger");
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = originalHTML;
            if (window.lucide) lucide.createIcons();
        }
    }
};

function toggleAuthModal() {
    const modal = document.getElementById('authModal');
    if (modal) {
        modal.classList.toggle('hidden');
        if (!modal.classList.contains('hidden')) {
            clearAlert();
        }
    }
}

function toggleUserDropdown() {
    const dropdown = document.getElementById('userDropdown');
    if (dropdown) dropdown.classList.toggle('hidden');
}

function toggleDeleteModal() {
    const modal = document.getElementById('deleteConfirmModal');
    const dropdown = document.getElementById('userDropdown');
    const deleteAlert = document.getElementById('deleteModalAlert');
    
    if (dropdown) dropdown.classList.add('hidden');
    if (deleteAlert) deleteAlert.classList.add('hidden');

    if (modal) modal.classList.toggle('hidden');
}

function toggleCategoryManagementModal() {
    const modal = document.getElementById('categoryManagementModal');
    if (modal) {
        modal.classList.toggle('hidden');
    }
}

// CONTROL DEL MODAL DE REASIGNACIÓN/ELIMINACIÓN DE CATEGORÍA DESDE JS
window.openAssignCategoryModal = async function() {
    const modal = document.getElementById('assignCategoryModal');
    if (modal) {
        modal.classList.remove('hidden');
        await populateAssignCategoryModal();
    }
};

window.closeAssignCategoryModal = function() {
    const modal = document.getElementById('assignCategoryModal');
    if (modal) modal.classList.add('hidden');
};

async function populateAssignCategoryModal() {
    const prodSelect = document.getElementById('assignProductId');
    const catSelect = document.getElementById('assignNewCategory');

    if (!prodSelect || !catSelect) return;

    try {
        const { data: productsData, error: prodErr } = await supabaseClient
            .from('products')
            .select('id, title, category')
            .order('title', { ascending: true });

        if (prodErr) throw prodErr;

        adminProductsCache = productsData || [];

        if (adminProductsCache.length === 0) {
            prodSelect.innerHTML = '<option value="">No hay productos registrados</option>';
        } else {
            prodSelect.innerHTML = adminProductsCache.map(p => {
                const catStr = formatCategoryValue(p.category);
                return `<option value="${p.id}">
                    ${p.title} ${catStr === 'sin-categoria' ? '(Sin Categoría ⚠️)' : ''}
                </option>`;
            }).join('');
        }

        const { data: categoriesData, error: catErr } = await supabaseClient
            .from('categories')
            .select('name, slug')
            .order('name', { ascending: true });

        if (catErr) throw catErr;

        let categoriesHTML = '<option value="">Selecciona una nueva categoría</option>';
        categoriesHTML += '<option value="sin-categoria">-- Sin Categoría --</option>';

        if (categoriesData && categoriesData.length > 0) {
            categoriesHTML += categoriesData.map(c => `<option value="${c.slug}">${c.name}</option>`).join('');
        }

        catSelect.innerHTML = categoriesHTML;

        updateCurrentCategoryPreview();

    } catch (err) {
        console.error("Error al cargar datos para asignar categoría:", err);
        showNotification("Error al cargar la lista de productos o categorías.", "danger");
    }
}

window.updateCurrentCategoryPreview = function() {
    const prodSelect = document.getElementById('assignProductId');
    const previewText = document.getElementById('currentCategoryText');

    if (!prodSelect || !previewText) return;

    const prodId = parseInt(prodSelect.value);
    const product = adminProductsCache.find(p => p.id === prodId);

    if (product) {
        const catStr = formatCategoryValue(product.category);
        const isUncategorized = catStr === 'sin-categoria';
        previewText.textContent = `Categoría actual: ${isUncategorized ? 'Sin categoría ⚠️' : catStr}`;
        previewText.className = `text-[11px] font-bold mt-1 ${isUncategorized ? 'text-danger' : 'text-brand'}`;
    } else {
        previewText.textContent = 'Categoría actual: --';
    }
};

window.handleAssignCategory = async function(event) {
    event.preventDefault();

    const btn = document.getElementById('btnSaveAssignCategory');
    const prodSelect = document.getElementById('assignProductId');
    const catSelect = document.getElementById('assignNewCategory');

    const productId = parseInt(prodSelect.value);
    const newCategorySlug = catSelect.value;

    if (!productId) {
        showNotification("Por favor selecciona un producto.", "danger");
        return;
    }

    if (!newCategorySlug) {
        showNotification("Por favor selecciona una categoría válida o '-- Sin Categoría --'.", "danger");
        return;
    }

    await executeCategoryUpdate(productId, newCategorySlug, btn);
};

window.handleRemoveCategoryFromProduct = async function() {
    const prodSelect = document.getElementById('assignProductId');
    const btn = document.getElementById('btnRemoveCategory');

    const productId = parseInt(prodSelect.value);

    if (!productId) {
        showNotification("Por favor selecciona un producto.", "danger");
        return;
    }

    await executeCategoryUpdate(productId, 'sin-categoria', btn, true);
};

async function executeCategoryUpdate(productId, targetCategorySlug, btnElement, isRemoving = false) {
    const originalHTML = btnElement ? btnElement.innerHTML : '';

    try {
        if (btnElement) {
            btnElement.disabled = true;
            btnElement.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Guardando...`;
            if (window.lucide) lucide.createIcons();
        }

        let updatePayload = { category: [targetCategorySlug] };
        let { error } = await supabaseClient
            .from('products')
            .update(updatePayload)
            .eq('id', productId);

        if (error) {
            updatePayload = { category: targetCategorySlug };
            const res = await supabaseClient
                .from('products')
                .update(updatePayload)
                .eq('id', productId);
            
            if (res.error) throw res.error;
        }

        const msg = isRemoving || targetCategorySlug === 'sin-categoria' 
            ? "Se quitó la categoría del producto correctamente." 
            : "¡Categoría del producto actualizada exitosamente!";

        showNotification(msg, "success");
        closeAssignCategoryModal();

        if (typeof loadProductsForDeductSelect === 'function') loadProductsForDeductSelect();

    } catch (err) {
        console.error("Error al actualizar la categoría:", err);
        showNotification(err.message || "No se pudo actualizar la categoría.", "danger");
    } finally {
        if (btnElement) {
            btnElement.disabled = false;
            btnElement.innerHTML = originalHTML;
            if (window.lucide) lucide.createIcons();
        }
    }
}

function showAlert(message, type = 'error') {
    const alertEl = document.getElementById('authAlert');
    if (!alertEl) return;

    alertEl.className = 'mb-4 p-3 rounded-xl text-xs font-medium flex items-center gap-2 border transition-all';

    if (type === 'error') {
        alertEl.classList.add('bg-danger/10', 'text-danger', 'border-danger/20');
    } else {
        alertEl.classList.add('bg-success/10', 'text-success', 'border-success/20');
    }

    alertEl.textContent = message;
    alertEl.classList.remove('hidden');
}

function clearAlert() {
    const alertEl = document.getElementById('authAlert');
    if (alertEl) {
        alertEl.classList.add('hidden');
        alertEl.textContent = '';
    }
}

function switchAuthTab(mode) {
    currentMode = mode;
    clearAlert();

    const tabLoginBtn = document.getElementById('tabLoginBtn');
    const tabRegisterBtn = document.getElementById('tabRegisterBtn');
    const submitBtn = document.getElementById('authSubmitBtn');
    const nameGroup = document.getElementById('nameFieldGroup');
    const nameInput = document.getElementById('authName');
    const passHint = document.getElementById('passHint');

    if (mode === 'register') {
        if (tabRegisterBtn) tabRegisterBtn.className = "w-1/2 py-2 text-sm font-bold border-b-2 border-brand text-brand transition-colors";
        if (tabLoginBtn) tabLoginBtn.className = "w-1/2 py-2 text-sm font-medium text-muted border-b-2 border-transparent hover:text-main transition-colors";
        if (submitBtn) submitBtn.textContent = "Crear mi cuenta";
        if (nameGroup) nameGroup.classList.remove('hidden');
        if (nameInput) nameInput.required = true;
        if (passHint) passHint.classList.remove('hidden');
    } else {
        if (tabLoginBtn) tabLoginBtn.className = "w-1/2 py-2 text-sm font-bold border-b-2 border-brand text-brand transition-colors";
        if (tabRegisterBtn) tabRegisterBtn.className = "w-1/2 py-2 text-sm font-medium text-muted border-b-2 border-transparent hover:text-main transition-colors";
        if (submitBtn) submitBtn.textContent = "Iniciar Sesión";
        if (nameGroup) nameGroup.classList.add('hidden');
        if (nameInput) nameInput.required = false;
        if (passHint) passHint.classList.add('hidden');
    }
}

document.addEventListener('click', (event) => {
    const container = document.getElementById('userMenuContainer');
    const dropdown = document.getElementById('userDropdown');
    if (container && !container.contains(event.target) && dropdown && !dropdown.classList.contains('hidden')) {
        dropdown.classList.add('hidden');
    }
});

// ELIMINACIÓN DE TALLA GLOBAL UTILIZANDO EL MODAL INTEGRADO
window.handleDeleteGlobalSize = async function(sizeId, sizeName) {
    window.handleDeleteSize(sizeId, sizeName);
};

// ==========================================
// 3. VALIDACIONES Y AUTENTICACIÓN
// ==========================================

function validatePassword(password) {
    const regex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{6,}$/;
    return regex.test(password);
}

async function loginWithGoogle() {
    clearAlert();
    try {
        const { error } = await supabaseClient.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: window.location.origin + window.location.pathname
            }
        });
        if (error) throw error;
    } catch (error) {
        showAlert("Error al conectar con Google: " + error.message);
    }
}

async function handleAuthSubmit(event) {
    event.preventDefault();
    clearAlert();

    const email = document.getElementById('authEmail').value.trim();
    const password = document.getElementById('authPassword').value;
    const nameInput = document.getElementById('authName');

    const submitBtn = document.getElementById('authSubmitBtn');
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.classList.add('opacity-50', 'cursor-not-allowed');
    }

    try {
        if (currentMode === 'register') {
            const fullName = nameInput ? nameInput.value.trim() : '';

            if (!fullName) {
                showAlert("Por favor, ingresa tu nombre completo.");
                return;
            }

            if (!validatePassword(password)) {
                showAlert("La contraseña debe incluir al menos 6 caracteres, una mayúscula, una minúscula y un número.");
                return;
            }

            const { data, error } = await supabaseClient.auth.signUp({
                email: email,
                password: password,
                options: { data: { full_name: fullName } }
            });

            if (error) {
                if (error.message.toLowerCase().includes("already registered")) {
                    showAlert("Este correo electrónico ya tiene una cuenta existente.");
                    return;
                }
                throw error;
            }

            if (data.session) {
                showAlert("¡Cuenta creada e iniciada exitosamente!", "success");
                setTimeout(() => {
                    toggleAuthModal();
                    document.getElementById('authForm').reset();
                }, 1200);
            } else if (data.user) {
                showAlert("Te hemos enviado un enlace de confirmación a tu correo.", "success");
                document.getElementById('authForm').reset();
            }

        } else {
            const { error } = await supabaseClient.auth.signInWithPassword({
                email: email,
                password: password
            });

            if (error) throw error;

            toggleAuthModal();
            document.getElementById('authForm').reset();
        }

    } catch (error) {
        showAlert(error.message);
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.classList.remove('opacity-50', 'cursor-not-allowed');
        }
    }
}

async function logout() {
    await supabaseClient.auth.signOut();
    const dropdown = document.getElementById('userDropdown');
    if (dropdown) dropdown.classList.add('hidden');
}

async function confirmDeleteAccount() {
    const confirmBtn = document.getElementById('confirmDeleteBtn');
    const deleteAlert = document.getElementById('deleteModalAlert');

    if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.classList.add('opacity-50', 'cursor-not-allowed');
    }

    try {
        const { error } = await supabaseClient.rpc('delete_user');
        if (error) throw error;

        if (deleteAlert) {
            deleteAlert.className = 'mb-4 p-2.5 rounded-xl text-xs font-medium border bg-success/10 text-success border-success/20 text-center';
            deleteAlert.textContent = "Tu cuenta ha sido eliminada correctamente.";
            deleteAlert.classList.remove('hidden');
        }

        setTimeout(async () => {
            toggleDeleteModal();
            await logout();
        }, 1500);

    } catch (error) {
        console.error("Error al borrar cuenta:", error);
        if (deleteAlert) {
            deleteAlert.className = 'mb-4 p-2.5 rounded-xl text-xs font-medium border bg-danger/10 text-danger border-danger/20 text-center';
            deleteAlert.textContent = "No se pudo eliminar: " + error.message;
            deleteAlert.classList.remove('hidden');
        }
    } finally {
        if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.classList.remove('opacity-50', 'cursor-not-allowed');
        }
    }
}

// ==========================================
// 4. ESTADO DE LA SESIÓN Y ROLES
// ==========================================

async function checkUserSession() {
    try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        currentUser = session?.user || null;
        await updateUserUI(currentUser);
        await loadCartForCurrentContext();

        if (document.getElementById('adminPanelBody')) {
            await initAdminSystem();
        }

        supabaseClient.auth.onAuthStateChange(async (event, session) => {
            const previousUser = currentUser;
            currentUser = session?.user || null;
            await updateUserUI(currentUser);

            if (event === 'SIGNED_IN' && !previousUser && currentUser) {
                await syncGuestCartToSupabase();
            } else {
                await loadCartForCurrentContext();
            }

            if (document.getElementById('adminPanelBody')) {
                await initAdminSystem();
            }
        });
    } catch (err) {
        console.error("Error consultando sesión:", err);
    }
}

async function updateUserUI(user) {
    const userAuthText = document.getElementById('userAuthText');
    const userAuthBtn = document.getElementById('userAuthBtn');
    const avatarContainer = document.getElementById('userAvatarContainer');
    const userChevron = document.getElementById('userChevron');
    const dropdownName = document.getElementById('dropdownUserName');
    const dropdownEmail = document.getElementById('dropdownUserEmail');
    const adminLinkBtn = document.getElementById('adminLinkBtn');

    if (user) {
        const name = user.user_metadata?.full_name || user.user_metadata?.display_name || user.email.split('@')[0];
        const email = user.email;

        if (userAuthText) userAuthText.textContent = name;
        if (dropdownName) dropdownName.textContent = name;
        if (dropdownEmail) dropdownEmail.textContent = email;

        if (avatarContainer) {
            avatarContainer.innerHTML = user.user_metadata?.avatar_url 
                ? `<img src="${user.user_metadata.avatar_url}" class="w-full h-full object-cover rounded-full">`
                : `<i data-lucide="user-check" class="w-4 h-4 text-brand"></i>`;
        }

        if (userChevron) userChevron.classList.remove('hidden');
        if (userAuthBtn) userAuthBtn.onclick = toggleUserDropdown;

        try {
            const { data: profile, error } = await supabaseClient
                .from('profiles')
                .select('role')
                .eq('id', user.id)
                .maybeSingle(); 

            if (error) {
                console.warn("Aviso al consultar el perfil:", error.message);
            }

            if (profile && profile.role) {
                currentUserRole = profile.role.toLowerCase();

                if (adminLinkBtn) {
                    if (currentUserRole === 'admin' || currentUserRole === 'superadmin') {
                        adminLinkBtn.classList.remove('hidden');
                    } else {
                        adminLinkBtn.classList.add('hidden');
                    }
                }
            } else {
                currentUserRole = 'client';
                if (adminLinkBtn) adminLinkBtn.classList.add('hidden');
            }
        } catch (err) {
            console.error("Error consultando el rol del usuario:", err.message);
        }

    } else {
        currentUserRole = 'client';
        if (userAuthText) userAuthText.textContent = "Iniciar Sesión";
        if (dropdownName) dropdownName.textContent = "";
        if (dropdownEmail) dropdownEmail.textContent = "";

        if (avatarContainer) avatarContainer.innerHTML = `<i data-lucide="user" class="w-4 h-4"></i>`;
        if (userChevron) userChevron.classList.add('hidden');
        if (userAuthBtn) userAuthBtn.onclick = toggleAuthModal;
        if (adminLinkBtn) adminLinkBtn.classList.add('hidden');
    }

    if (window.lucide) window.lucide.createIcons();
}

// ==========================================
// 5. LÓGICA Y CONTROL DEL CARRITO POR TALLA
// ==========================================

async function loadCartForCurrentContext() {
    if (currentUser) {
        try {
            const { data, error } = await supabaseClient
                .from('cart_items')
                .select('product_id, size, quantity')
                .eq('user_id', currentUser.id);

            if (error) throw error;

            if (data && data.length > 0) {
                cart = data.map(item => {
                    const product = typeof products !== 'undefined' ? products.find(p => p.id === item.product_id) : null;
                    return product ? {
                        id: product.id,
                        title: product.title,
                        priceUSD: product.priceUSD,
                        image: product.image,
                        size: item.size || 'M',
                        quantity: item.quantity
                    } : null;
                }).filter(Boolean);
            } else {
                cart = [];
            }

        } catch (err) {
            console.error("Error al cargar carrito desde Supabase:", err.message);
            cart = [];
        }
    } else {
        cart = JSON.parse(localStorage.getItem('jireh_cart_guest')) || [];
    }

    renderCartUI();
}

async function syncGuestCartToSupabase() {
    const guestCart = JSON.parse(localStorage.getItem('jireh_cart_guest')) || [];
    
    if (guestCart.length > 0 && currentUser) {
        try {
            const { data: remoteCart, error: fetchErr } = await supabaseClient
                .from('cart_items')
                .select('product_id, size, quantity')
                .eq('user_id', currentUser.id);

            if (fetchErr) throw fetchErr;

            const upsertData = guestCart.map(guestItem => {
                const existingRemote = remoteCart?.find(r => r.product_id === guestItem.id && r.size === guestItem.size);
                const finalQuantity = existingRemote ? existingRemote.quantity + guestItem.quantity : guestItem.quantity;

                return {
                    user_id: currentUser.id,
                    product_id: guestItem.id,
                    size: guestItem.size,
                    quantity: finalQuantity
                };
            });

            const { error } = await supabaseClient
                .from('cart_items')
                .upsert(upsertData, { onConflict: 'user_id,product_id,size' });

            if (!error) {
                localStorage.removeItem('jireh_cart_guest');
            }
        } catch (err) {
            console.error("Error migrando carrito local:", err.message);
        }
    }

    await loadCartForCurrentContext();
}

function toggleCartDrawer() {
    const backdrop = document.getElementById('cartBackdrop');
    const panel = document.getElementById('cartPanel');

    if (!backdrop || !panel) return;

    const isOpen = !panel.classList.contains('translate-x-full');

    if (isOpen) {
        panel.classList.add('translate-x-full');
        backdrop.classList.add('opacity-0', 'pointer-events-none');
    } else {
        panel.classList.remove('translate-x-full');
        backdrop.classList.remove('opacity-0', 'pointer-events-none');
    }
}

async function addToCart(productId, selectedSize) {
    if (typeof products === 'undefined') return;
    const product = products.find(p => p.id === productId);
    if (!product) return;

    const sizeObj = product.sizes ? product.sizes.find(s => s.size === selectedSize) : null;
    const maxStock = sizeObj ? sizeObj.stock : 0;

    if (maxStock <= 0) {
        showNotification(`Lo sentimos, la talla ${selectedSize} se encuentra agotada.`, 'danger');
        return;
    }

    const existingItem = cart.find(item => item.id === productId && item.size === selectedSize);
    const currentQty = existingItem ? existingItem.quantity : 0;

    if (currentQty + 1 > maxStock) {
        showNotification(`No hay más stock disponible para la talla ${selectedSize}.`, 'danger');
        return;
    }

    const newQuantity = currentQty + 1;

    if (existingItem) {
        existingItem.quantity = newQuantity;
        showNotification(`Se sumó +1 en talla ${selectedSize}`, 'success');
    } else {
        cart.push({
            id: product.id,
            title: product.title,
            priceUSD: product.priceUSD,
            image: product.image,
            size: selectedSize,
            quantity: 1
        });
        showNotification(`Nuevo producto agregado al carrito`, 'success');
    }

    renderCartUI();
    toggleCartDrawer();

    if (currentUser) {
        try {
            const { error } = await supabaseClient
                .from('cart_items')
                .upsert({
                    user_id: currentUser.id,
                    product_id: productId,
                    size: selectedSize,
                    quantity: newQuantity
                }, { onConflict: 'user_id,product_id,size' });

            if (error) throw error;
        } catch (err) {
            console.error("Error guardando en Supabase:", err.message);
        }
    } else {
        localStorage.setItem('jireh_cart_guest', JSON.stringify(cart));
    }
}

async function addNewSizeFromCart(productId, newSize) {
    if (typeof products === 'undefined') return;
    const product = products.find(p => p.id === productId);
    if (!product) return;

    const sizeObj = product.sizes ? product.sizes.find(s => s.size === newSize) : null;
    const maxStock = sizeObj ? sizeObj.stock : 0;

    if (maxStock <= 0) {
        showNotification(`La talla ${newSize} se encuentra agotada.`, 'danger');
        return;
    }

    const existingItem = cart.find(item => item.id === productId && item.size === newSize);
    const currentQty = existingItem ? existingItem.quantity : 0;

    if (currentQty + 1 > maxStock) {
        showNotification(`No hay más stock disponible para la talla ${newSize}.`, 'danger');
        return;
    }

    const newQuantity = currentQty + 1;

    if (existingItem) {
        existingItem.quantity = newQuantity;
        showNotification(`Se sumó +1 en talla ${newSize}`, 'success');
    } else {
        cart.push({
            id: product.id,
            title: product.title,
            priceUSD: product.priceUSD,
            image: product.image,
            size: newSize,
            quantity: 1
        });
        showNotification(`Nuevo producto agregado al carrito`, 'success');
    }

    renderCartUI();

    if (currentUser) {
        try {
            await supabaseClient
                .from('cart_items')
                .upsert({
                    user_id: currentUser.id,
                    product_id: productId,
                    size: newSize,
                    quantity: newQuantity
                }, { onConflict: 'user_id,product_id,size' });
        } catch (err) {
            console.error("Error al guardar en Supabase:", err.message);
        }
    } else {
        localStorage.setItem('jireh_cart_guest', JSON.stringify(cart));
    }
}

async function updateCartQuantity(productId, size, delta) {
    const itemIndex = cart.findIndex(item => item.id === productId && item.size === size);
    if (itemIndex === -1) return;

    const product = typeof products !== 'undefined' ? products.find(p => p.id === productId) : null;
    const sizeObj = product?.sizes?.find(s => s.size === size);
    const maxStock = sizeObj ? sizeObj.stock : 999;

    const newQuantity = cart[itemIndex].quantity + delta;

    if (delta > 0 && newQuantity > maxStock) {
        showNotification(`Límite alcanzado. Stock máximo: ${maxStock} unidades.`, 'danger');
        return;
    }

    if (newQuantity <= 0) {
        cart.splice(itemIndex, 1);
    } else {
        cart[itemIndex].quantity = newQuantity;
    }

    renderCartUI();

    if (currentUser) {
        try {
            if (newQuantity <= 0) {
                const { error } = await supabaseClient
                    .from('cart_items')
                    .delete()
                    .eq('user_id', currentUser.id)
                    .eq('product_id', productId)
                    .eq('size', size);

                if (error) throw error;
            } else {
                const { error } = await supabaseClient
                    .from('cart_items')
                    .upsert({
                        user_id: currentUser.id,
                        product_id: productId,
                        size: size,
                        quantity: newQuantity
                    }, { onConflict: 'user_id,product_id,size' });

                if (error) throw error;
            }
        } catch (err) {
            console.error("Error al actualizar en Supabase:", err.message);
        }
    } else {
        localStorage.setItem('jireh_cart_guest', JSON.stringify(cart));
    }
}

function renderCartUI() {
    const cartCountEl = document.getElementById('cartCount');
    const cartListEl = document.getElementById('cartItemsList');
    const totalUSDEl = document.getElementById('cartTotalUSD');
    const totalBSEl = document.getElementById('cartTotalBS');

    if (!cartCountEl || !cartListEl) return;

    const totalItems = cart.reduce((acc, item) => acc + item.quantity, 0);
    cartCountEl.textContent = totalItems;

    if (cart.length === 0) {
        cartListEl.innerHTML = `
            <div class="text-center py-16 text-muted">
                <i data-lucide="shopping-bag" class="w-12 h-12 mx-auto mb-3 opacity-30"></i>
                <p class="text-sm font-medium">Tu carrito está vacío</p>
            </div>
        `;
    } else {
        cartListEl.innerHTML = cart.map((item) => {
            const itemPriceBs = typeof bcvRate !== 'undefined' && bcvRate ? (item.priceUSD * bcvRate).toFixed(2) : '...';
            const productData = typeof products !== 'undefined' ? products.find(p => p.id === item.id) : null;

            let sizeButtonsHTML = '';
            if (productData && productData.sizes && productData.sizes.length > 0) {
                sizeButtonsHTML = productData.sizes.map(s => {
                    const isCurrentSize = s.size === item.size;
                    const isOutOfStock = s.stock === 0;

                    let btnClasses = "px-2 py-0.5 text-[10px] font-bold rounded-md border transition-all uppercase ";
                    
                    if (isCurrentSize) {
                        btnClasses += "bg-brand border-brand text-white shadow-xs pointer-events-none";
                    } else if (isOutOfStock) {
                        btnClasses += "bg-input/50 border-line text-muted opacity-40 line-through cursor-not-allowed";
                    } else {
                        btnClasses += "bg-card border-line text-main hover:border-brand cursor-pointer";
                    }

                    return `
                        <button 
                            type="button"
                            ${isOutOfStock || isCurrentSize ? 'disabled' : ''} 
                            onclick="addNewSizeFromCart(${item.id}, '${s.size}')"
                            class="${btnClasses}"
                            title="${isCurrentSize ? 'Talla actual de esta fila' : 'Agregar en talla ' + s.size}">
                            ${s.size}
                        </button>
                    `;
                }).join('');
            } else {
                sizeButtonsHTML = `<span class="px-2 py-0.5 text-[10px] font-bold bg-brand text-white rounded-md uppercase">${item.size}</span>`;
            }

            return `
                <div class="flex flex-col gap-2 bg-page p-3 rounded-xl border border-line">
                    <div class="flex items-center gap-3">
                        <img src="${item.image}" alt="${item.title}" class="w-14 h-14 object-cover rounded-lg bg-input flex-shrink-0">
                        
                        <div class="flex-1 min-w-0">
                            <h4 class="font-semibold text-xs text-main truncate">${item.title}</h4>
                            <p class="text-xs font-bold text-main mt-0.5">$${item.priceUSD} <span class="text-[10px] text-muted font-normal">(${itemPriceBs} Bs)</span></p>
                        </div>

                        <button type="button" onclick="updateCartQuantity(${item.id}, '${item.size}', -${item.quantity})" class="text-muted hover:text-danger p-1 transition-colors">
                            <i data-lucide="trash-2" class="w-4 h-4"></i>
                        </button>
                    </div>

                    <div class="flex items-center justify-between pt-2 mt-1 gap-2">
                        <div class="flex items-center gap-1.5 flex-wrap">
                            <span class="text-[10px] font-semibold text-muted">Tallas:</span>
                            <div class="flex gap-1">
                                ${sizeButtonsHTML}
                            </div>
                        </div>

                        <div class="flex items-center gap-2 bg-card border border-line rounded-lg px-2 py-0.5">
                            <button type="button" onclick="updateCartQuantity(${item.id}, '${item.size}', -1)" class="w-5 h-5 flex items-center justify-center text-main hover:text-brand font-bold text-xs">-</button>
                            <span class="text-xs font-bold text-main px-1">${item.quantity}</span>
                            <button type="button" onclick="updateCartQuantity(${item.id}, '${item.size}', 1)" class="w-5 h-5 flex items-center justify-center text-main hover:text-brand font-bold text-xs">+</button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }

    const totalUSD = cart.reduce((acc, item) => acc + (item.priceUSD * item.quantity), 0);
    const totalBS = typeof bcvRate !== 'undefined' && bcvRate ? (totalUSD * bcvRate) : 0;

    if (totalUSDEl) totalUSDEl.textContent = `$${totalUSD.toFixed(2)}`;
    if (totalBSEl) totalBSEl.textContent = `${totalBS.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs`;

    if (window.lucide) window.lucide.createIcons();
}

function checkoutWhatsApp() {
    if (cart.length === 0) {
        showNotification("Tu carrito está vacío.", "danger");
        return;
    }

    const totalUSD = cart.reduce((acc, item) => acc + (item.priceUSD * item.quantity), 0);
    const totalBS = typeof bcvRate !== 'undefined' && bcvRate ? (totalUSD * bcvRate).toFixed(2) : 'A consultar';
    
    const userName = currentUser 
        ? (currentUser.user_metadata?.full_name || currentUser.email)
        : "un cliente";

    let message = `¡Hola! Soy *${userName}* y quisiera realizar el siguiente pedido:\n\n`;
    
    cart.forEach((item, index) => {
        message += `*${index + 1}. ${item.title}*\n`;
        message += `   • Talla: ${item.size}\n`;
        message += `   • Cantidad: ${item.quantity}\n`;
        message += `   • Precio unitario: $${item.priceUSD}\n`;
        message += `   • Subtotal: $${item.priceUSD * item.quantity}\n\n`;
    });

    message += `------------------------------\n`;
    message += `💵 *Total USD:* $${totalUSD.toFixed(2)}\n`;
    message += `🇻🇪 *Total Bs (Tasa BCV ${typeof bcvRate !== 'undefined' && bcvRate ? bcvRate.toFixed(2) : ''}):* ${totalBS} Bs\n\n`;
    message += `¿Me indican los métodos de pago para concretar?`;

    const phone = typeof PHONE_NUMBER !== 'undefined' ? PHONE_NUMBER : '';
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank');
}

// ==========================================
// 6. CREACIÓN DE PRODUCTOS Y GESTOR DE TALLAS DINÁMICAS
// ==========================================

let globalSizesCache = [];

// Función para cargar las tallas globales en el selector del formulario de creación de productos
async function loadSizesForProductCreation() {
    const container = document.getElementById('sizesContainer');
    if (!container) return;

    try {
        const { data: sizes, error } = await supabaseClient
            .from('sizes')
            .select('*')
            .order('name', { ascending: true });

        if (error) throw error;
        globalSizesCache = sizes || [];
        
        // Renderizamos la primera fila por defecto con las tallas de Supabase
        container.innerHTML = '';
        addSizeInputRow();

    } catch (err) {
        console.error("Error al cargar tallas globales para productos:", err);
    }
}

window.addSizeInputRow = function(sizeVal = '', stockVal = '') {
    const container = document.getElementById('sizesContainer');
    if (!container) return;

    // Construimos las opciones del <select> con las tallas globales de Supabase
    let sizeOptionsHTML = '<option value="">Selecciona una talla</option>';
    if (globalSizesCache.length > 0) {
        sizeOptionsHTML += globalSizesCache.map(s => 
            `<option value="${s.name}" ${s.name === sizeVal ? 'selected' : ''}>${s.name}</option>`
        ).join('');
    } else {
        sizeOptionsHTML += `<option value="${sizeVal || 'M'}" selected>${sizeVal || 'M'}</option>`;
    }

    const row = document.createElement('div');
    row.className = "size-row flex items-center gap-2 animate-fadeIn";
    row.innerHTML = `
        <select class="size-name-input flex-1 bg-page border border-line rounded-xl px-3 py-2 text-xs font-semibold text-main focus:outline-none focus:border-brand uppercase" required>
            ${sizeOptionsHTML}
        </select>
        <input type="number" placeholder="Stock" min="0" value="${stockVal}" class="size-stock-input w-24 bg-page border border-line rounded-xl px-3 py-2 text-xs font-semibold text-main focus:outline-none focus:border-brand" required>
        <button type="button" onclick="removeSizeInputRow(this)" class="p-2 text-muted hover:text-danger rounded-xl hover:bg-danger/10 transition-colors" title="Eliminar fila">
            <i data-lucide="trash-2" class="w-4 h-4"></i>
        </button>
    `;

    container.appendChild(row);
    if (window.lucide) window.lucide.createIcons();
};

window.removeSizeInputRow = function(btn) {
    const container = document.getElementById('sizesContainer');
    if (!container) return;

    const rows = container.querySelectorAll('.size-row');
    if (rows.length <= 1) {
        showNotification("Debes mantener al menos una talla configurada.", "danger");
        return;
    }

    const row = btn.closest('.size-row');
    if (row) row.remove();
};

window.getDynamicSizesData = function() {
    const container = document.getElementById('sizesContainer');
    if (!container) return [];

    const rows = container.querySelectorAll('.size-row');
    const sizes = [];

    rows.forEach(row => {
        const sizeSelect = row.querySelector('.size-name-input');
        const stockInput = row.querySelector('.size-stock-input');

        if (sizeSelect && stockInput) {
            const size = sizeSelect.value.trim().toUpperCase();
            const stock = parseInt(stockInput.value) || 0;

            if (size) {
                sizes.push({ size, stock });
            }
        }
    });

    return sizes;
};

// ==========================================
// 7. FUNCIONALIDADES DEL PANEL ADMINISTRATIVO Y CATEGORÍAS
// ==========================================

window.handleSaveNewCategory = async function(event) {
    if (event) event.preventDefault();

    const nameInput = document.getElementById('newCategoryName');
    const slugInput = document.getElementById('newCategorySlug');
    const btnSave = document.getElementById('btnSaveCategory');

    if (!nameInput || !slugInput) return;

    const name = nameInput.value.trim();
    let slug = slugInput.value.trim().toLowerCase();

    if (!name) {
        showNotification("Por favor ingresa el nombre de la categoría.", "danger");
        return;
    }

    if (!slug) {
        slug = name.toLowerCase()
            .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
            .replace(/[^a-z0-9 -]/g, "")
            .replace(/\s+/g, "-")
            .replace(/-+/g, "-");
    }

    const originalHTML = btnSave ? btnSave.innerHTML : '';

    try {
        if (btnSave) {
            btnSave.disabled = true;
            btnSave.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Guardando...`;
            if (window.lucide) lucide.createIcons();
        }

        const { error } = await supabaseClient
            .from('categories')
            .insert([{ name: name, slug: slug }]);

        if (error) throw error;

        showNotification("¡Categoría creada exitosamente!", "success");

        nameInput.value = '';
        slugInput.value = '';

        await loadCategoriesAdminList();
        if (typeof fetchCategoriesFromSupabase === 'function') fetchCategoriesFromSupabase();

    } catch (err) {
        console.error("Error al guardar nueva categoría:", err);
        showNotification(err.message || "No se pudo crear la categoría.", "danger");
    } finally {
        if (btnSave) {
            btnSave.disabled = false;
            btnSave.innerHTML = originalHTML;
            if (window.lucide) lucide.createIcons();
        }
    }
};

window.loadCategoriesAdminList = async function() {
    await renderCategoriesInAdminPanel();
};

async function renderCategoriesInAdminPanel() {
    const listEl = document.getElementById('adminCategoriesList');
    if (!listEl) return;

    try {
        const { data: categories, error } = await supabaseClient
            .from('categories')
            .select('*')
            .order('name', { ascending: true });

        if (error) throw error;

        categoriesCache = categories || [];

        if (categoriesCache.length === 0) {
            listEl.innerHTML = `<p class="text-xs text-muted py-2">No hay categorías registradas.</p>`;
            return;
        }

        listEl.innerHTML = categoriesCache.map(cat => `
            <div class="flex items-center justify-between p-2.5 bg-card rounded-xl border border-line text-xs font-semibold text-main">
                <span class="truncate">${cat.name}</span>
                <span class="text-[10px] text-muted font-mono bg-page px-2 py-0.5 rounded-md border border-line">${cat.slug}</span>
            </div>
        `).join('');

    } catch (err) {
        console.error("Error renderizando categorías en el admin:", err);
    }
}

async function loadRegisteredUsers() {
    const tbody = document.getElementById('usersListTable');
    if (!tbody) return;

    tbody.innerHTML = `
        <tr>
            <td colspan="3" class="py-4 text-center text-muted">
                <div class="flex items-center justify-center gap-2">
                    <i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i>
                    <span>Cargando usuarios...</span>
                </div>
            </td>
        </tr>`;
    if (window.lucide) window.lucide.createIcons();

    try {
        const { data: profiles, error } = await supabaseClient
            .from('profiles')
            .select('id, email, role')
            .order('email', { ascending: true });

        if (error) throw error;

        if (!profiles || profiles.length === 0) {
            tbody.innerHTML = `<tr><td colspan="3" class="py-4 text-center text-muted">No se encontraron usuarios registrados.</td></tr>`;
            return;
        }

        tbody.innerHTML = profiles.map(user => {
            const currentRole = (user.role || 'client').toLowerCase();
            const isSuperadmin = currentRole === 'superadmin';
            const isAdmin = currentRole === 'admin';

            let roleBadgeClass = "bg-input text-muted border-line";
            if (isSuperadmin) roleBadgeClass = "bg-brand/10 text-brand border-brand/30";
            else if (isAdmin) roleBadgeClass = "bg-success/10 text-success border-success/30";

            return `
                <tr class="hover:bg-input/30 transition-colors">
                    <td class="py-3 font-medium text-main">${user.email || 'Sin correo registrado'}</td>
                    <td class="py-3">
                        <span class="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border ${roleBadgeClass}">
                            ${currentRole}
                        </span>
                    </td>
                    <td class="py-3 text-right">
                        ${isSuperadmin 
                            ? `<span class="text-[10px] font-bold text-muted uppercase">Propietario</span>`
                            : `<button onclick="updateUserRole('${user.id}', '${isAdmin ? 'client' : 'admin'}')" 
                                      class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-all shadow-xs border ${
                                          isAdmin 
                                          ? 'bg-danger/10 text-danger border-danger/30 hover:bg-danger hover:text-white' 
                                          : 'bg-brand/10 text-brand border-brand/30 hover:bg-brand hover:text-white'
                                      }">
                                  ${isAdmin ? 'Quitar Admin' : 'Hacer Admin'}
                               </button>`
                        }
                    </td>
                </tr>
            `;
        }).join('');

        if (window.lucide) window.lucide.createIcons();

    } catch (err) {
        console.error("Error cargando lista de usuarios:", err);
        tbody.innerHTML = `<tr><td colspan="3" class="py-4 text-center text-danger">Error al obtener usuarios: ${err.message}</td></tr>`;
    }
}

async function updateUserRole(userId, newRole) {
    try {
        const { error } = await supabaseClient
            .from('profiles')
            .update({ role: newRole })
            .eq('id', userId);

        if (error) throw error;

        showNotification(`Permisos actualizados correctamente a '${newRole}'.`, "success");
        await loadRegisteredUsers();
    } catch (err) {
        console.error("Error al actualizar rol de usuario:", err);
        showNotification(err.message || "Error cambiando el rol", "danger");
    }
}

async function initAdminSystem() {
    const roleBadge = document.getElementById('roleBadge');
    const deniedView = document.getElementById('deniedView');
    const deniedEmail = document.getElementById('deniedEmail');
    const adminPanelBody = document.getElementById('adminPanelBody');
    const superadminSection = document.getElementById('superadminSection');

    if (!adminPanelBody) return; 

    try {
        if (currentUserRole === 'admin' || currentUserRole === 'superadmin') {
            if (roleBadge) {
                roleBadge.textContent = currentUserRole.toUpperCase();
                roleBadge.className = "text-[11px] font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-success/10 text-success border border-success/30";
            }

            if (deniedView) deniedView.classList.add('hidden');
            if (adminPanelBody) adminPanelBody.classList.remove('hidden');

            if (currentUserRole === 'superadmin' && superadminSection) {
                superadminSection.classList.remove('hidden');
                await loadRegisteredUsers();
            }

            await loadProductsForDeductSelect();
            if (typeof loadCategoriesSelect === 'function') await loadCategoriesSelect();
            await renderCategoriesInAdminPanel();

        } else {
            if (roleBadge) {
                roleBadge.textContent = "ACCESO RESTRINGIDO";
                roleBadge.className = "text-[11px] font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-danger/10 text-danger border border-danger/30";
            }

            if (deniedEmail && currentUser) deniedEmail.textContent = currentUser.email;
            if (deniedView) deniedView.classList.remove('hidden');
            if (adminPanelBody) adminPanelBody.classList.add('hidden');
        }

    } catch (error) {
        console.error("Error inicializando el panel administrativo:", error);
    }
}

async function loadProductsForDeductSelect() {
    const select = document.getElementById('deductProductId');
    const deleteSelect = document.getElementById('deleteSelectProductId');

    try {
        const { data: productsData, error } = await supabaseClient
            .from('products')
            .select('id, title, product_sizes(size, stock)')
            .order('title', { ascending: true });

        if (error) throw error;

        adminProductsCache = productsData || [];

        if (adminProductsCache.length === 0) {
            if (select) select.innerHTML = '<option value="">No hay productos registrados</option>';
            if (deleteSelect) deleteSelect.innerHTML = '<option value="">No hay productos registrados</option>';
            return;
        }

        const optionsHTML = adminProductsCache.map(p => `<option value="${p.id}">${p.title}</option>`).join('');

        if (select) select.innerHTML = optionsHTML;
        if (deleteSelect) deleteSelect.innerHTML = optionsHTML;

    } catch (err) {
        console.error("Error cargando productos:", err);
    }
}

// INICIALIZACIÓN GLOBAL DE LA SESIÓN Y SUSCRIPCIÓN EN TIEMPO REAL
document.addEventListener('DOMContentLoaded', () => {
    checkUserSession();
    setupRealtimeSubscriptions();
});