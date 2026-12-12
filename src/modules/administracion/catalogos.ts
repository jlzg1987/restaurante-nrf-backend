export const catalogos = [
  {
    "key": "categorias_menu",
    "title": "Categorías",
    "scope": "empresa",
    "fields": [
      {
        "key": "nombre",
        "label": "Nombre",
        "type": "n"
      }
    ],
    "columns": [
      "id",
      "nombre"
    ]
  },
  {
    "key": "platos",
    "title": "Platos",
    "scope": "empresa",
    "fields": [
      {
        "key": "categoria_id",
        "label": "Categoría",
        "type": "id:categorias_menu"
      },
      {
        "key": "nombre",
        "label": "Nombre",
        "type": "n"
      },
      {
        "key": "descripcion",
        "label": "Descripción",
        "type": "s"
      },
      {
        "key": "imagen_url",
        "label": "URL de imagen",
        "type": "s"
      },
      {
        "key": "precio",
        "label": "Precio",
        "type": "money"
      }
    ],
    "columns": [
      "id",
      "categoria_id",
      "nombre",
      "descripcion",
      "imagen_url",
      "precio"
    ]
  },
  {
    "key": "mesas",
    "title": "Mesas",
    "scope": "sucursal",
    "fields": [
      {
        "key": "codigo",
        "label": "Código",
        "type": "short"
      },
      {
        "key": "capacidad",
        "label": "Capacidad",
        "type": "int"
      }
    ],
    "columns": [
      "id",
      "codigo",
      "capacidad",
      "estado"
    ]
  },
  {
    "key": "estaciones",
    "title": "Estaciones de cocina",
    "scope": "sucursal",
    "fields": [
      {
        "key": "nombre",
        "label": "Nombre",
        "type": "n"
      }
    ],
    "columns": [
      "id",
      "nombre"
    ]
  },
  {
    "key": "menus_diarios",
    "title": "Menús y carta",
    "scope": "sucursal",
    "fields": [
      {
        "key": "nombre",
        "label": "Nombre",
        "type": "n"
      },
      {
        "key": "modalidad",
        "label": "Modalidad",
        "type": "enum:DIARIO,PERMANENTE,PROGRAMADO"
      },
      {
        "key": "fecha",
        "label": "Fecha",
        "type": "menudate"
      },
      {
        "key": "dias_semana",
        "label": "Días de la semana",
        "type": "weekmask"
      },
      {
        "key": "activo",
        "label": "Activo",
        "type": "bool"
      }
    ],
    "columns": [
      "id",
      "nombre",
      "modalidad",
      "fecha",
      "dias_semana",
      "activo"
    ]
  },
  {
    "key": "unidades_medida",
    "title": "Unidades de medida",
    "scope": "empresa",
    "fields": [
      {
        "key": "codigo",
        "label": "Código",
        "type": "unit"
      },
      {
        "key": "nombre",
        "label": "Nombre",
        "type": "n"
      },
      {
        "key": "dimension",
        "label": "Dimensión",
        "type": "enum:MASA,VOLUMEN,CONTEO"
      }
    ],
    "columns": [
      "id",
      "codigo",
      "nombre",
      "dimension"
    ]
  },
  {
    "key": "insumos",
    "title": "Insumos",
    "scope": "empresa",
    "fields": [
      {
        "key": "unidad_id",
        "label": "Unidad",
        "type": "id:unidades_medida"
      },
      {
        "key": "nombre",
        "label": "Nombre",
        "type": "n"
      },
      {
        "key": "perecedero",
        "label": "Perecedero",
        "type": "bool"
      }
    ],
    "columns": [
      "id",
      "unidad_id",
      "nombre",
      "perecedero"
    ]
  },
  {
    "key": "bodegas",
    "title": "Bodegas",
    "scope": "sucursal",
    "fields": [
      {
        "key": "nombre",
        "label": "Nombre",
        "type": "n"
      }
    ],
    "columns": [
      "id",
      "nombre"
    ]
  },
  {
    "key": "proveedores",
    "title": "Proveedores",
    "scope": "empresa",
    "fields": [
      {
        "key": "nombre",
        "label": "Nombre",
        "type": "n"
      },
      {
        "key": "documento",
        "label": "Documento",
        "type": "shortopt"
      },
      {
        "key": "email",
        "label": "Correo",
        "type": "email"
      },
      {
        "key": "telefono",
        "label": "Teléfono",
        "type": "shortopt"
      }
    ],
    "columns": [
      "id",
      "nombre",
      "documento",
      "email",
      "telefono"
    ]
  },
  {
    "key": "clientes",
    "title": "Clientes",
    "scope": "empresa",
    "fields": [
      {
        "key": "nombre",
        "label": "Nombre",
        "type": "n"
      },
      {
        "key": "documento",
        "label": "Documento",
        "type": "shortopt"
      },
      {
        "key": "email",
        "label": "Correo",
        "type": "email"
      },
      {
        "key": "telefono",
        "label": "Teléfono",
        "type": "shortopt"
      }
    ],
    "columns": [
      "id",
      "nombre",
      "documento",
      "email",
      "telefono"
    ]
  },
  {
    "key": "reservas",
    "title": "Reservas",
    "scope": "sucursal",
    "fields": [],
    "columns": [
      "id",
      "nombre_contacto",
      "inicio",
      "fin",
      "comensales",
      "estado"
    ]
  },
  {
    "key": "pedidos",
    "title": "Pedidos",
    "scope": "sucursal",
    "fields": [],
    "columns": [
      "id",
      "canal",
      "tipo",
      "estado",
      "creado_en"
    ]
  },
  {
    "key": "cuentas",
    "title": "Caja y cuentas",
    "scope": "sucursal",
    "fields": [],
    "columns": [
      "id",
      "estado",
      "creado_en"
    ]
  },
  {
    "key": "ordenes_compra",
    "title": "Compras",
    "scope": "sucursal",
    "fields": [],
    "columns": [
      "id",
      "proveedor_id",
      "estado",
      "creado_en"
    ]
  },
  {
    "key": "gastos",
    "title": "Finanzas / gastos",
    "scope": "sucursal",
    "fields": [],
    "columns": [
      "id",
      "concepto",
      "monto",
      "fecha",
      "estado"
    ]
  },
  {
    "key": "promociones",
    "title": "Promociones",
    "scope": "empresa",
    "fields": [],
    "columns": [
      "id",
      "nombre",
      "tipo",
      "inicio",
      "fin",
      "activo"
    ]
  }
];
