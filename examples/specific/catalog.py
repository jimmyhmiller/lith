def specimens():
    return [('Basalt', 'Igneous', 8), ('Granite', 'Igneous', 5),
            ('Marble', 'Metamorphic', 3), ('Slate', 'Metamorphic', 6),
            ('Sandstone', 'Sedimentary', 4)]

def rock_families():
    return sorted({family for _, family, _ in specimens()})
