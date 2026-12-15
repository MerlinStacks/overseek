import { useState, useRef } from 'react';
import type { LucideIcon } from 'lucide-react';
import { X, Trash2, Copy, Type, Image as ImageIcon, Table, DollarSign, Settings, Upload, Loader2, CheckCircle, AlertCircle, User, LayoutTemplate, Bold, Italic, AlignLeft, AlignCenter, AlignRight, Heading, FileText, QrCode } from 'lucide-react';
import { useScopedMutation } from '../hooks/useScopedMutation';
import { isRecord } from '../utils/responseValidation';
import { abortable } from '../utils/abortable';

interface DesignerItemStyle {
    fontSize?: string;
    fontWeight?: string;
    fontStyle?: string;
    textAlign?: 'left' | 'center' | 'right';
    autoFit?: boolean;
}

interface DesignerItem {
    id: string;
    type: string;
    content?: string;
    logo?: string;
    businessDetails?: string;
    style?: DesignerItemStyle;
    [key: string]: unknown;
}

interface DesignerPropertiesProps {
    items: DesignerItem[];
    selectedId: string | null;
    onUpdateItem: (updates: Record<string, unknown>) => void;
    onDeleteItem: () => void;
    onDuplicateItem?: () => void;
    onClose: () => void;
    token?: string;
    accountId?: string;
    templateId?: string | null;
}


const TYPE_CONFIG: Record<string, { icon: LucideIcon; label: string; color: string }> = {
    header: { icon: Heading, label: 'Header', color: 'text-slate-600 bg-slate-50' },
    text: { icon: Type, label: 'Text Block', color: 'text-[var(--brand-text)] bg-[var(--brand-subtle)]' },
    image: { icon: ImageIcon, label: 'Image', color: 'text-[var(--brand-text)] bg-[var(--brand-subtle)]' },
    order_details: { icon: FileText, label: 'Order Details', color: 'text-[var(--brand-text)] bg-[var(--brand-subtle)]' },
    customer_details: { icon: User, label: 'Customer Details', color: 'text-[var(--brand-text)] bg-[var(--brand-subtle)]' },
    order_table: { icon: Table, label: 'Order Items', color: 'text-[var(--brand-text)] bg-[var(--brand-subtle)]' },
    totals: { icon: DollarSign, label: 'Totals', color: 'text-[var(--brand-text)] bg-[var(--brand-subtle)]' },
    payment_block: { icon: QrCode, label: 'Payment Block', color: 'text-[var(--brand-text)] bg-[var(--brand-subtle)]' },
    footer: { icon: LayoutTemplate, label: 'Footer', color: 'text-slate-600 bg-slate-50' }
};

/**
 * DesignerProperties - Property editor panel for selected canvas items.
 * Allows editing content and deleting items.
 */
export function DesignerProperties(props: DesignerPropertiesProps) {
    return <ScopedDesignerProperties key={JSON.stringify([props.selectedId, props.accountId, props.token, props.templateId])} {...props} />;
}

function ScopedDesignerProperties({ items, selectedId, onUpdateItem, onDeleteItem, onDuplicateItem, onClose, token, accountId }: DesignerPropertiesProps) {
    const selectedItem = items.find(i => i.id === selectedId);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const mutation = useScopedMutation();
    const isUploading = mutation.busy;
    const [uploadError, setUploadError] = useState<string | null>(null);
    const [isDragging, setIsDragging] = useState(false);

    if (!selectedItem) return null;

    const config = TYPE_CONFIG[selectedItem.type] || TYPE_CONFIG.text;
    const Icon = config.icon;

    /**
     * Handles image file upload to server.
     * Uses FormData for multipart upload to /api/invoices/templates/upload-image.
     * @param updateField - The item field to update with the uploaded URL ('content' for images, 'logo' for header logos)
     */
    const handleImageUpload = async (file: File, updateField: 'content' | 'logo' = 'content') => {
        if (mutation.isPending()) return;
        if (!token || !accountId) {
            setUploadError('Authentication required');
            return;
        }

        // Validate file type
        const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/svg+xml', 'image/webp'];
        if (!allowedTypes.includes(file.type)) {
            setUploadError('Invalid file type. Use PNG, JPG, GIF, SVG, or WebP.');
            return;
        }

        // Validate file size (max 5MB)
        if (file.size === 0 || file.size > 5 * 1024 * 1024) {
            setUploadError('File too large. Maximum size is 5MB.');
            return;
        }

        setUploadError(null);

        const result = await mutation.run(async signal => {
            const formData = new FormData();
            formData.append('file', file);

            const response = await abortable(fetch('/api/invoices/templates/upload-image', {
                method: 'POST',
                signal,
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'X-Account-ID': accountId
                },
                body: formData
            }), signal);

            if (!response.ok) {
                throw new Error('Upload failed');
            }

            const data: unknown = await abortable(response.json(), signal);
            if (!isRecord(data) || data.success !== true || typeof data.url !== 'string' || !/^\/uploads\/invoices\/[a-zA-Z0-9._-]+$/.test(data.url)) throw new Error('Invalid image confirmation');
            return data.url;
        }, 'Could not confirm the image upload. Your existing image is unchanged.');
        if (result.ok) onUpdateItem({ [updateField]: result.value });
    };

    const updateStyle = (key: keyof DesignerItemStyle, value: string | boolean) => {
        const currentStyle = selectedItem.style || {};
        onUpdateItem({
            style: {
                ...currentStyle,
                [key]: value
            }
        });
    };

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) handleImageUpload(file);
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleImageUpload(file);
    };

    return (
        <div className="w-80 bg-white dark:bg-slate-800 border-l border-slate-200 dark:border-slate-700 flex flex-col z-20">
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-3">
                    <div className={`w-9 h-9 rounded-lg ${config.color} flex items-center justify-center`}>
                        <Icon size={18} />
                    </div>
                    <div>
                        <h3 className="font-bold text-slate-700 text-sm">{config.label}</h3>
                        <p className="text-xs text-slate-400">Edit properties</p>
                    </div>
                </div>
                <button
                    type="button" aria-label="Close properties"
                    onClick={onClose}
                    className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-all"
                >
                    <X size={18} />
                </button>
            </div>

            {/* Content Editor */}
            <div className="flex-1 overflow-y-auto p-5">
                <fieldset disabled={isUploading} className="space-y-5">
                    {(uploadError || mutation.error) && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{uploadError || mutation.error}</p>}
                    {isUploading && <p role="status">Uploading image...</p>}
                    {/* Settings Section */}
                    <div>
                        <div className="flex items-center gap-2 mb-3">
                            <Settings size={14} className="text-slate-400" />
                            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Settings</span>
                        </div>

                        {selectedItem.type === 'header' && (
                            <div className="space-y-4">
                                {/* Logo Upload */}
                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 mb-2">Logo Image</label>
                                    <div
                                        className={`relative border-2 border-dashed rounded-xl p-4 text-center transition-all cursor-pointer
                                            ${isDragging ? 'border-[var(--primary-color)] bg-[var(--brand-subtle)]' : 'border-slate-200 hover:border-[var(--primary-color)] hover:bg-[var(--brand-subtle)]'}
                                            ${isUploading ? 'opacity-60 pointer-events-none' : ''}`}
                                        onClick={(e) => {
                                            if ((e.target as HTMLElement).closest('button')) return;
                                            fileInputRef.current?.click();
                                        }}
                                        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
                                        onDragLeave={() => setIsDragging(false)}
                                        onDrop={(e) => {
                                            e.preventDefault();
                                            setIsDragging(false);
                                            const file = e.dataTransfer.files?.[0];
                                            if (file) handleImageUpload(file, 'logo');
                                        }}
                                    >
                                        <input
                                            ref={fileInputRef}
                                            type="file"
                                            accept="image/png,image/jpeg,image/gif,image/svg+xml,image/webp"
                                            className="hidden"
                                            onChange={(e) => {
                                                const file = e.target.files?.[0];
                                                e.target.value = '';
                                                if (file) handleImageUpload(file, 'logo');
                                            }}
                                        />
                                        <button type="button" onClick={() => fileInputRef.current?.click()} className="text-sm text-[var(--brand-text)]">Choose logo image</button>
                                        {isUploading ? (
                                            <div className="flex flex-col items-center gap-1">
                                                <Loader2 size={20} className="text-[var(--brand-text)] animate-spin" />
                                                <span className="text-xs text-[var(--brand-text)]">Uploading...</span>
                                            </div>
                                        ) : selectedItem.logo ? (
                                            <div className="flex flex-col items-center gap-2">
                                                <img src={selectedItem.logo} alt="Logo" className="w-20 h-16 object-contain rounded border border-slate-200" />
                                                <button
                                                    type="button"
                                                    onClick={(e) => { e.stopPropagation(); onUpdateItem({ logo: '' }); }}
                                                    className="text-xs text-red-500 hover:text-red-600"
                                                >
                                                    Remove logo
                                                </button>
                                            </div>
                                        ) : (
                                            <div className="flex flex-col items-center gap-1">
                                                <Upload size={20} className="text-slate-400" />
                                                <span className="text-xs text-slate-500">Drop logo or click to upload</span>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Business Details */}
                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 mb-2">Business Details</label>
                                    <textarea aria-label="Business Details"
                                        className="w-full text-sm border border-slate-200 rounded-xl shadow-xs focus:border-[var(--primary-color)] focus:ring-2 focus:ring-[var(--focus-color)] p-3 resize-none transition-all"
                                        rows={5}
                                        maxLength={20000}
                                        placeholder={"Company Name\n123 Street Address\nCity, State ZIP\nABN: 12 345 678 901\nPh: (02) 1234 5678"}
                                        value={selectedItem.businessDetails || ''}
                                        onChange={e => onUpdateItem({ businessDetails: e.target.value })}
                                    />
                                </div>

                                {uploadError && (
                                    <div className="flex items-center gap-2 p-2 bg-red-50 rounded-lg border border-red-100">
                                        <AlertCircle size={14} className="text-red-500" />
                                        <span className="text-xs text-red-600">{uploadError}</span>
                                    </div>
                                )}

                                <p className="text-xs text-slate-400">
                                    Header with logo and business info appears on first page only.
                                </p>
                            </div>
                        )}

                        {selectedItem.type === 'text' && (
                            <div className="space-y-4">
                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 mb-2">Content</label>
                                    <textarea aria-label="Text content"
                                        className="w-full text-sm border border-slate-200 rounded-xl shadow-xs focus:border-[var(--primary-color)] focus:ring-2 focus:ring-[var(--focus-color)] p-3 resize-none transition-all"
                                        rows={6}
                                        maxLength={20000}
                                        placeholder="Enter your text content..."
                                        value={selectedItem.content || ''}
                                        onChange={e => onUpdateItem({ content: e.target.value })}
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 mb-2">Typography</label>
                                    <div className="flex items-center gap-2 mb-2">
                                        <select aria-label="Font size"
                                            className="flex-1 text-sm border border-slate-200 rounded-lg p-2"
                                            value={selectedItem.style?.fontSize || '14px'}
                                            onChange={(e) => updateStyle('fontSize', e.target.value)}
                                        >
                                            <option value="12px">Small (12px)</option>
                                            <option value="14px">Normal (14px)</option>
                                            <option value="16px">Medium (16px)</option>
                                            <option value="18px">Large (18px)</option>
                                            <option value="24px">Heading (24px)</option>
                                            <option value="32px">Title (32px)</option>
                                        </select>
                                    </div>
                                    <label className="flex items-center gap-2 mb-2 cursor-pointer group">
                                        <div className="relative">
                                            <input
                                                type="checkbox"
                                                checked={selectedItem.style?.autoFit !== false}
                                                onChange={(e) => updateStyle('autoFit', e.target.checked)}
                                                className="sr-only peer"
                                            />
                                            <div className="w-9 h-5 bg-slate-200 rounded-full peer peer-checked:bg-[var(--primary-color)] transition-colors"></div>
                                            <div className="absolute left-0.5 top-0.5 w-4 h-4 bg-white rounded-full shadow-sm peer-checked:translate-x-4 transition-transform"></div>
                                        </div>
                                        <span className="text-xs font-medium text-slate-600 group-hover:text-slate-800">Auto-fit text to block</span>
                                    </label>
                                    <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
                                        <button
                                            type="button" aria-pressed={selectedItem.style?.fontWeight === 'bold'}
                                            onClick={() => updateStyle('fontWeight', selectedItem.style?.fontWeight === 'bold' ? 'normal' : 'bold')}
                                            className={`p-1.5 rounded-md transition-all ${selectedItem.style?.fontWeight === 'bold' ? 'bg-white shadow-xs text-[var(--brand-text)]' : 'text-slate-500 hover:text-slate-700'}`}
                                            title="Bold"
                                        >
                                            <Bold size={16} />
                                        </button>
                                        <button
                                            type="button" aria-pressed={selectedItem.style?.fontStyle === 'italic'}
                                            onClick={() => updateStyle('fontStyle', selectedItem.style?.fontStyle === 'italic' ? 'normal' : 'italic')}
                                            className={`p-1.5 rounded-md transition-all ${selectedItem.style?.fontStyle === 'italic' ? 'bg-white shadow-xs text-[var(--brand-text)]' : 'text-slate-500 hover:text-slate-700'}`}
                                            title="Italic"
                                        >
                                            <Italic size={16} />
                                        </button>
                                        <div className="w-px h-4 bg-slate-300 mx-1" />
                                        <button
                                            type="button" aria-pressed={!selectedItem.style?.textAlign || selectedItem.style.textAlign === 'left'}
                                            onClick={() => updateStyle('textAlign', 'left')}
                                            className={`p-1.5 rounded-md transition-all ${(!selectedItem.style?.textAlign || selectedItem.style?.textAlign === 'left') ? 'bg-white shadow-xs text-[var(--brand-text)]' : 'text-slate-500 hover:text-slate-700'}`}
                                            title="Align Left"
                                        >
                                            <AlignLeft size={16} />
                                        </button>
                                        <button
                                            type="button" aria-pressed={selectedItem.style?.textAlign === 'center'}
                                            onClick={() => updateStyle('textAlign', 'center')}
                                            className={`p-1.5 rounded-md transition-all ${selectedItem.style?.textAlign === 'center' ? 'bg-white shadow-xs text-[var(--brand-text)]' : 'text-slate-500 hover:text-slate-700'}`}
                                            title="Align Center"
                                        >
                                            <AlignCenter size={16} />
                                        </button>
                                        <button
                                            type="button" aria-pressed={selectedItem.style?.textAlign === 'right'}
                                            onClick={() => updateStyle('textAlign', 'right')}
                                            className={`p-1.5 rounded-md transition-all ${selectedItem.style?.textAlign === 'right' ? 'bg-white shadow-xs text-[var(--brand-text)]' : 'text-slate-500 hover:text-slate-700'}`}
                                            title="Align Right"
                                        >
                                            <AlignRight size={16} />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}

                        {selectedItem.type === 'image' && (
                            <div className="space-y-4">
                                {/* Upload Zone */}
                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 mb-2">Upload Image</label>
                                    <div
                                        className={`relative border-2 border-dashed rounded-xl p-6 text-center transition-all cursor-pointer
                                            ${isDragging ? 'border-[var(--primary-color)] bg-[var(--brand-subtle)]' : 'border-slate-200 hover:border-[var(--primary-color)] hover:bg-[var(--brand-subtle)]'}
                                            ${isUploading ? 'opacity-60 pointer-events-none' : ''}`}
                                        onClick={(e) => {
                                            if ((e.target as HTMLElement).closest('button')) return;
                                            fileInputRef.current?.click();
                                        }}
                                        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
                                        onDragLeave={() => setIsDragging(false)}
                                        onDrop={handleDrop}
                                    >
                                        <input
                                            ref={fileInputRef}
                                            type="file"
                                            accept="image/png,image/jpeg,image/gif,image/svg+xml,image/webp"
                                            className="hidden"
                                            onChange={handleFileSelect}
                                        />
                                        <button type="button" onClick={() => fileInputRef.current?.click()} className="text-sm text-[var(--brand-text)]">Choose image</button>
                                        {isUploading ? (
                                            <div className="flex flex-col items-center gap-2">
                                                <Loader2 size={24} className="text-[var(--brand-text)] animate-spin" />
                                                <span className="text-sm text-[var(--brand-text)] font-medium">Uploading...</span>
                                            </div>
                                        ) : (
                                            <div className="flex flex-col items-center gap-2">
                                                <Upload size={24} className="text-slate-400" />
                                                <span className="text-sm text-slate-500">Drop image or click to upload</span>
                                                <span className="text-xs text-slate-400">PNG, JPG, GIF, SVG, WebP (max 5MB)</span>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Error Message */}
                                {uploadError && (
                                    <div className="flex items-center gap-2 p-3 bg-red-50 rounded-xl border border-red-100">
                                        <AlertCircle size={16} className="text-red-500 shrink-0" />
                                        <span className="text-xs text-red-600">{uploadError}</span>
                                    </div>
                                )}

                                {/* Success/Preview */}
                                {selectedItem.content && (
                                    <div className="p-3 bg-slate-50 rounded-xl">
                                        <div className="flex items-center gap-2 mb-2">
                                            <CheckCircle size={14} className="text-emerald-500" />
                                            <p className="text-xs font-medium text-slate-500">Image loaded</p>
                                        </div>
                                        <img
                                            src={selectedItem.content}
                                            alt="Preview"
                                            className="w-full h-24 object-contain rounded-lg bg-white border border-slate-200"
                                            onError={(e) => {
                                                (e.target as HTMLImageElement).style.display = 'none';
                                            }}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => onUpdateItem({ content: '' })}
                                            className="mt-2 text-xs text-red-500 hover:text-red-600 transition-colors"
                                        >
                                            Remove image
                                        </button>
                                    </div>
                                )}
                            </div>
                        )}

                        {selectedItem.type === 'order_details' && (
                            <div className="p-4 bg-sky-50 rounded-xl border border-sky-100">
                                <p className="text-sm font-medium text-sky-700 mb-1">Order Information</p>
                                <p className="text-xs text-sky-600 leading-relaxed">
                                    Displays order number, date, and payment method. Data is pulled automatically from the selected order.
                                </p>
                            </div>
                        )}

                        {selectedItem.type === 'order_table' && (
                            <div className="p-4 bg-emerald-50 rounded-xl border border-emerald-100">
                                <p className="text-sm font-medium text-emerald-700 mb-1">Auto-Generated Table</p>
                                <p className="text-xs text-emerald-600 leading-relaxed">
                                    Displays order line items with product name, SKU, metadata, quantity, price, and total.
                                </p>
                            </div>
                        )}

                        {selectedItem.type === 'totals' && (
                            <div className="p-4 bg-amber-50 rounded-xl border border-amber-100">
                                <p className="text-sm font-medium text-amber-700 mb-1">Auto-Calculated</p>
                                <p className="text-xs text-amber-600 leading-relaxed">
                                    Displays subtotal, shipping, tax, and grand total. Values are calculated from order data.
                                </p>
                            </div>
                        )}

                        {selectedItem.type === 'payment_block' && (
                            <div className="space-y-3">
                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 mb-2">Pay URL (supports placeholders)</label>
                                    <input aria-label="Pay URL"
                                        className="w-full text-sm border border-slate-200 rounded-xl shadow-xs focus:border-[var(--primary-color)] focus:ring-2 focus:ring-[var(--focus-color)] p-3 transition-all"
                                        maxLength={20000}
                                        placeholder="https://pay.example.com/invoice/{{invoice.number}}"
                                        value={selectedItem.content || ''}
                                        onChange={(e) => onUpdateItem({ content: e.target.value })}
                                    />
                                </div>
                                <p className="text-xs text-slate-400">
                                    Leave empty to use the template-level Pay URL from invoice settings.
                                </p>
                            </div>
                        )}

                        {selectedItem.type === 'customer_details' && (
                            <div className="p-4 bg-[var(--brand-subtle)] rounded-xl border border-[var(--brand-border)]">
                                <p className="text-sm font-medium text-[var(--brand-text)] mb-1">Customer Information</p>
                                <p className="text-xs text-[var(--brand-text)] leading-relaxed">
                                    Automatically displays the customer's billing and shipping details, including name, address, and contact info.
                                </p>
                            </div>
                        )}

                        {selectedItem.type === 'footer' && (
                            <div className="space-y-3">
                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 mb-2">Footer Content</label>
                                    <textarea aria-label="Footer content"
                                        className="w-full text-sm border border-slate-200 rounded-xl shadow-xs focus:border-[var(--primary-color)] focus:ring-2 focus:ring-[var(--focus-color)] p-3 resize-none transition-all"
                                        rows={4}
                                        maxLength={20000}
                                        placeholder="Enter footer text (e.g., Thank you for your business)..."
                                        value={selectedItem.content || ''}
                                        onChange={e => onUpdateItem({ content: e.target.value })}
                                    />
                                </div>
                                <p className="text-xs text-slate-400">
                                    This content will only appear on the last page of the invoice.
                                </p>
                            </div>
                        )}
                    </div>
                </fieldset>
            </div>

            {/* Actions Footer */}
            <div className="p-4 border-t border-slate-100 bg-slate-50/50 space-y-2">
                {onDuplicateItem && (
                    <button
                        type="button" disabled={isUploading}
                        onClick={onDuplicateItem}
                        className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-[var(--brand-subtle)] text-[var(--brand-text)] rounded-xl hover:bg-[var(--brand-subtle)] text-sm font-semibold transition-all border border-[var(--brand-border)] hover:border-[var(--brand-border)]"
                    >
                        <Copy size={16} />
                        Duplicate Component
                        <span className="text-xs text-[var(--brand-text)] ml-auto">Ctrl+D</span>
                    </button>
                )}
                <button
                    type="button" disabled={isUploading}
                    onClick={onDeleteItem}
                    className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-red-50 text-red-600 rounded-xl hover:bg-red-100 text-sm font-semibold transition-all border border-red-100 hover:border-red-200"
                >
                    <Trash2 size={16} />
                    Delete Component
                    <span className="text-xs text-red-400 ml-auto">Del</span>
                </button>
            </div>
        </div>
    );
}
