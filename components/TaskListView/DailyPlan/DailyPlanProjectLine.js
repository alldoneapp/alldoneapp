import React from 'react'
import { Text, View } from 'react-native'

import { planStyles as s } from './dailyPlanStyles'

/** The project line above its tasks, the same in every step: dot, name, count, optional note and action. */
export default function DailyPlanProjectLine({ project, meta, note, children }) {
    return (
        <View style={s.projectHeader}>
            <View style={s.projectHeaderText}>
                <View style={[s.projectDot, !!project?.color && { backgroundColor: project.color }]} />
                <Text style={s.projectName} numberOfLines={1}>
                    {project?.name || ''}
                </Text>
                <Text style={s.projectMeta}>{meta}</Text>
                {!!note && <Text style={s.projectNote}>{note}</Text>}
            </View>
            {children}
        </View>
    )
}
