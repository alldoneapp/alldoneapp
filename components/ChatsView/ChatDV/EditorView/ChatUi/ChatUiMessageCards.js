import React from 'react'

import ChatUiCard from './ChatUiCard'
import { readToolCards, toolCardKey } from './chatUiToolCards'
import { isMcpWrittenChatCard } from '../../../../../functions/shared/mcpActor'

/** Which of an answer's cards are drawn: `{ cards, ui, mcpCard }`, `ui` null when none. */
export function readMessageCards({ ui, toolCards, creatorId, via, isAssistant }) {
    // A member's own comment never shows a card; one an MCP client posted in their name does.
    const mcpCard = !isAssistant && !!ui && isMcpWrittenChatCard(ui, { creatorId, via })
    return {
        cards: isAssistant ? readToolCards(toolCards) : [],
        ui: (isAssistant || mcpCard) && !!ui ? ui : null,
        mcpCard,
    }
}

export const hasMessageCards = props => {
    const { cards, ui } = readMessageCards(props)
    return cards.length > 0 || !!ui
}

/**
 * The cards of one chat answer, in the order the chat view draws them: the cards tool calls attached
 * (`toolCards`, in call order), then the card the model chose with show_ui (`ui`). Shared by the
 * chat view and Assistant Mode (MessageItemBody) and, since AT-3317, the comment popup (Comment), so a
 * card looks and acts the same everywhere.
 *
 * - `objectType` is the chat's comment collection (`chat.type`, e.g. 'tasks' or 'topics'), where a
 *   press or reply is recorded.
 * - An MCP-written card (`isMcpWrittenChatCard`) has no assistant to answer its replies.
 */
export default function ChatUiMessageCards({
    ui,
    toolCards,
    uiState,
    projectId,
    objectType,
    objectId,
    commentId,
    creatorId,
    via,
    isAssistant,
    assistantId,
}) {
    const { cards, ui: modelCard, mcpCard } = readMessageCards({ ui, toolCards, creatorId, via, isAssistant })
    if (!cards.length && !modelCard) return null
    return (
        <>
            {cards.map((card, index) => (
                <ChatUiCard
                    key={toolCardKey(card, index)}
                    ui={card}
                    uiState={uiState}
                    projectId={projectId}
                    objectType={objectType}
                    objectId={objectId}
                    commentId={commentId}
                    assistantId={assistantId}
                />
            ))}
            {!!modelCard && (
                <ChatUiCard
                    ui={modelCard}
                    uiState={uiState}
                    projectId={projectId}
                    objectType={objectType}
                    objectId={objectId}
                    commentId={commentId}
                    assistantId={mcpCard ? null : assistantId}
                />
            )}
        </>
    )
}
