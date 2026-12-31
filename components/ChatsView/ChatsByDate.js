import React, { useRef } from 'react'
import { View } from 'react-native'
import DismissibleItem from '../UIComponents/DismissibleItem'
import FlatHeading from '../TaskListView/FlatHeading'
import { flatListStyles } from '../TaskListView/flatList'
import { getFlatDayText } from '../TaskListView/Header/flatDateText'
import EditChat from './EditChat'
import ChatItem from './ChatItem'
import { isSomeChatEditOpen } from './Utils/ChatHelper'

/**
 * The chats of one day under a quiet heading (AT-3448). Today always renders, because it holds the
 * form for a new chat, which the "+" in the project's strip opens through `newChatRef`; without
 * chats it has no heading.
 */
const ChatsByDate = ({ project, date, dateString, data = [], newChatRef }) => {
    const isToday = dateString === 'TODAY'
    const dismissibleRefs = useRef({}).current

    return (
        <View style={data.length > 0 && flatListStyles.group}>
            {data.length > 0 && <FlatHeading testID="chats-date-heading">{getFlatDayText(date)}</FlatHeading>}

            {isToday && (
                <DismissibleItem
                    ref={newChatRef}
                    defaultComponent={<></>}
                    modalComponent={
                        <EditChat
                            formType={'new'}
                            projectId={project.id}
                            onCancelAction={() => {
                                newChatRef?.current?.toggleModal()
                            }}
                        />
                    }
                />
            )}

            {data.map(item => {
                return (
                    <DismissibleItem
                        key={item.id}
                        ref={ref => {
                            if (ref) {
                                dismissibleRefs[`${item.id}`] = ref
                            }
                        }}
                        defaultComponent={
                            <ChatItem
                                chat={item}
                                project={project}
                                openEditModal={() => {
                                    !isSomeChatEditOpen() && dismissibleRefs[`${item.id}`].openModal()
                                }}
                            />
                        }
                        modalComponent={
                            <EditChat
                                formType={'edit'}
                                project={project}
                                projectId={project.id}
                                onCancelAction={() => {
                                    dismissibleRefs[`${item.id}`].toggleModal()
                                }}
                                chat={item}
                            />
                        }
                    />
                )
            })}
        </View>
    )
}

export default ChatsByDate
