import type { Edge, Node } from '@xyflow/react';

export type FlowIssueSeverity = 'warning' | 'blocking';

export interface FlowIssue {
    id: string;
    nodeId?: string;
    severity: FlowIssueSeverity;
    message: string;
}

const OPERATORS_WITHOUT_VALUE = new Set(['is_set', 'not_set']);
const SUPPORTED_ACTIONS = new Set([
    'SEND_EMAIL',
    'SEND_SMS',
    'ADD_TAG',
    'GENERATE_COUPON',
    'ADD_ORDER_NOTE',
    'UPDATE_ORDER_STATUS',
    'UNSUBSCRIBE',
    'EXIT',
]);

const ALLOWED_DELAY_UNITS = new Set(['minutes', 'hours', 'days', 'weeks', 'months']);
const ALLOWED_ORDER_STATUSES = new Set(['pending', 'processing', 'on-hold', 'completed', 'cancelled', 'refunded', 'failed']);
const ALLOWED_DISCOUNT_TYPES = new Set(['percent', 'fixed_cart']);
const SUPPORTED_TRIGGERS = new Set([
    'ORDER_CREATED',
    'ORDER_PAID',
    'ORDER_COMPLETED',
    'ORDER_STATUS_CHANGED',
    'FIRST_ORDER',
    'ABANDONED_CART',
    'REVIEW_LEFT',
    'ARTWORK_UPLOADED',
    'ARTWORK_APPROVAL_REQUESTED',
    'ARTWORK_APPROVED',
    'ARTWORK_CHANGES_REQUESTED',
    'ARTWORK_OVERRIDE_USED',
    'SHIPMENT_RECEIVED_BY_CARRIER',
    'SHIPMENT_IN_TRANSIT',
    'SHIPMENT_OUT_FOR_DELIVERY',
    'SHIPMENT_DELIVERY_ATTEMPTED',
    'SHIPMENT_DELIVERED',
    'SHIPMENT_EXCEPTION',
    'CUSTOMER_CREATED',
    'NO_PURCHASE_IN_X_DAYS',
    'TAG_ADDED',
    'MESSAGE_RECEIVED',
    'CONVERSATION_ASSIGNED',
    'CONVERSATION_CLOSED',
]);

function getNodeConfig(node: Node): Record<string, unknown> {
    const data = (node.data || {}) as Record<string, unknown>;
    return ((data.config || {}) as Record<string, unknown>) || {};
}

function hasText(value: unknown) {
    return String(value || '').trim().length > 0;
}

function isEmailLike(value: string) {
    return /^\S+@\S+\.\S+$/.test(value);
}

function isMergeTag(value: string) {
    return /\{\{[^}]+\}\}/.test(value);
}

function hasConditionValue(condition: Record<string, unknown>) {
    const operator = String(condition.operator || '');
    if (OPERATORS_WITHOUT_VALUE.has(operator)) return true;
    return hasText(condition.value);
}

export function getSupportedFlowActionIds() {
    return SUPPORTED_ACTIONS;
}

export function validateFlow(nodes: Node[], edges: Edge[]): FlowIssue[] {
    const issues: FlowIssue[] = [];
    const nodeIds = new Set(nodes.map((node) => node.id));
    const triggerNodes = nodes.filter((node) => node.type === 'trigger');

    if (nodes.length === 0) {
        issues.push({ id: 'flow-empty', severity: 'warning', message: 'Add a trigger to start this flow.' });
        return issues;
    }

    if (triggerNodes.length === 0) {
        issues.push({ id: 'missing-trigger', severity: 'blocking', message: 'Flow needs a trigger before it can run.' });
    }

    if (triggerNodes.length > 1) {
        issues.push({ id: 'multiple-triggers', severity: 'blocking', message: 'Flow must have one trigger.' });
    }

    const connected = new Set<string>();
    const outgoingByNode = new Map<string, Edge[]>();
    edges.forEach((edge) => {
        connected.add(edge.target);
        const outgoing = outgoingByNode.get(edge.source);
        if (outgoing) outgoing.push(edge);
        else outgoingByNode.set(edge.source, [edge]);
        if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
            issues.push({ id: `dangling-edge-${edge.id}`, severity: 'blocking', message: 'A connection points to a missing step.' });
        }
    });

    nodes.forEach((node) => {
        const config = getNodeConfig(node);
        const outgoing = outgoingByNode.get(node.id) ?? [];

        if (node.type !== 'trigger' && !connected.has(node.id)) {
            issues.push({ id: `disconnected-in-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'This step is not connected to the flow.' });
        }

        if (node.type !== 'condition' && outgoing.length > 1) {
            issues.push({ id: `duplicate-out-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'This step has more than one outgoing path.' });
        }

        if (node.type === 'trigger' && outgoing.length === 0) {
            issues.push({ id: `trigger-no-next-${node.id}`, nodeId: node.id, severity: 'warning', message: 'Trigger has no next step.' });
        }

        if (node.type === 'trigger') {
            const triggerType = String(config.triggerType || '').toUpperCase();
            if (!SUPPORTED_TRIGGERS.has(triggerType)) {
                issues.push({ id: `unsupported-trigger-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'This trigger is not implemented yet.' });
            }
        }

        if (node.type === 'action') {
            const actionType = String(config.actionType || 'SEND_EMAIL');
            if (!SUPPORTED_ACTIONS.has(actionType)) {
                issues.push({ id: `unsupported-action-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'This action is not implemented yet.' });
            }

            if (actionType === 'SEND_EMAIL') {
                const emailCategory = String(config.emailCategory || (config.isTransactional ? 'TRANSACTIONAL' : 'MARKETING'));
                const htmlContent = String(config.htmlContent || config.body || config.html || '');
                const subject = String(config.subject || '');
                const to = String(config.to || '{{customer.email}}');

                if (!hasText(to)) issues.push({ id: `email-to-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Email recipient is required.' });
                const invalidRecipients = to.split(',').map((entry) => entry.trim()).filter(Boolean).filter((recipient) => !isMergeTag(recipient) && !isEmailLike(recipient));
                if (invalidRecipients.length > 0) issues.push({ id: `email-to-invalid-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Email recipient must be an email address or merge tag.' });
                if (!hasText(subject)) issues.push({ id: `email-subject-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Email subject is required.' });
                if (!hasText(htmlContent)) issues.push({ id: `email-content-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Email content is empty.' });
                if (config.overrideFrom) {
                    const fromEmail = String(config.fromEmail || '').trim();
                    const replyToEmail = String(config.replyToEmail || '').trim();
                    if (fromEmail && !isEmailLike(fromEmail)) issues.push({ id: `email-from-invalid-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Override From Email is invalid.' });
                    if (replyToEmail && !isEmailLike(replyToEmail)) issues.push({ id: `email-reply-to-invalid-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Reply To Email is invalid.' });
                }
                if (subject.length > 80) issues.push({ id: `email-subject-long-${node.id}`, nodeId: node.id, severity: 'warning', message: 'Subject is long and may be truncated in inboxes.' });
                if (emailCategory === 'MARKETING' && !htmlContent.toLowerCase().includes('unsubscribe')) {
                    issues.push({ id: `email-unsubscribe-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Marketing email should include unsubscribe wording or link.' });
                }
                if (emailCategory === 'MARKETING' && !htmlContent.includes('{{unsubscribe_url}}')) {
                    issues.push({ id: `email-unsubscribe-url-${node.id}`, nodeId: node.id, severity: 'warning', message: 'Add {{unsubscribe_url}} so each recipient gets a working unsubscribe link.' });
                }
            }

            if (actionType === 'SEND_SMS' && !hasText(config.smsMessage) && !hasText(config.body) && !hasText(config.message)) {
                issues.push({ id: `sms-content-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'SMS content is required.' });
            }
            if (actionType === 'ADD_TAG' && !hasText(config.tagName)) {
                issues.push({ id: `tag-name-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Tag name is required.' });
            }
            if (actionType === 'GENERATE_COUPON') {
                const amount = Number(config.amount);
                const expiryDays = Number(config.expiryDays);
                if (!ALLOWED_DISCOUNT_TYPES.has(String(config.discountType || ''))) {
                    issues.push({ id: `coupon-type-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Coupon discount type is invalid.' });
                }
                if (!Number.isFinite(amount) || amount <= 0) {
                    issues.push({ id: `coupon-amount-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Coupon amount must be greater than zero.' });
                }
                if (!Number.isInteger(expiryDays) || expiryDays <= 0) {
                    issues.push({ id: `coupon-expiry-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Coupon expiry must be at least one day.' });
                }
            }
            if (actionType === 'ADD_ORDER_NOTE' && !hasText(config.noteContent)) {
                issues.push({ id: `order-note-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Order note content is required.' });
            }
            if (actionType === 'UPDATE_ORDER_STATUS' && !ALLOWED_ORDER_STATUSES.has(String(config.orderStatus || ''))) {
                issues.push({ id: `order-status-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Target order status is invalid.' });
            }
        }

        if (node.type === 'delay') {
            const delayMode = String(config.delayMode || 'SPECIFIC_PERIOD').toUpperCase();
            const duration = Number(config.duration || config.value || 0);
            const unit = String(config.unit || 'hours').toLowerCase();
            if (delayMode !== 'SPECIFIC_PERIOD') {
                issues.push({ id: `delay-mode-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'This delay mode is not supported yet.' });
            }
            if (!Number.isFinite(duration) || duration <= 0) {
                issues.push({ id: `delay-duration-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Delay duration must be greater than zero.' });
            }
            if (!ALLOWED_DELAY_UNITS.has(unit)) {
                issues.push({ id: `delay-unit-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Delay unit is invalid.' });
            }
            if (config.delayUntilTimeEnabled || config.delayUntilDaysEnabled || config.useContactTimezone || config.jumpIfPassed) {
                issues.push({ id: `delay-constraints-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Advanced delay constraints are not supported yet.' });
            }
        }

        if (node.type === 'condition') {
            const conditions = Array.isArray(config.conditions) ? config.conditions as Record<string, unknown>[] : [];
            const hasAdvancedRule = conditions.some((condition) => hasText(condition.field) && hasText(condition.operator) && hasConditionValue(condition));
            const hasLegacyRule = hasText(config.field) && hasText(config.operator) && (OPERATORS_WITHOUT_VALUE.has(String(config.operator || '')) || hasText(config.value));

            if (!hasAdvancedRule && !hasLegacyRule) {
                issues.push({ id: `condition-rule-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Condition needs at least one complete rule.' });
            }

            const trueEdges = outgoing.filter((edge) => edge.sourceHandle === 'true');
            const falseEdges = outgoing.filter((edge) => edge.sourceHandle === 'false');
            if (trueEdges.length !== 1 || falseEdges.length !== 1 || outgoing.length > 2) {
                issues.push({ id: `condition-branches-${node.id}`, nodeId: node.id, severity: 'blocking', message: 'Condition needs exactly one YES and one NO branch.' });
            }
        }
    });

    return issues;
}

export function groupFlowIssuesByNode(issues: FlowIssue[]) {
    return issues.reduce<Record<string, FlowIssue[]>>((acc, issue) => {
        if (!issue.nodeId) return acc;
        acc[issue.nodeId] = [...(acc[issue.nodeId] || []), issue];
        return acc;
    }, {});
}
